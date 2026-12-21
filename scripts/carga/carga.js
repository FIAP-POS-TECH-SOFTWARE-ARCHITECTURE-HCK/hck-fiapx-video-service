// Teste de carga do FIAP X: N vídeos de uma vez, acompanhados até o estado final.
// k6 run -e GATEWAY_URL=https://<gateway> -e QUANTIDADE=20 carga.js
import http from "k6/http";
import { check, sleep } from "k6";
import { Counter, Gauge, Rate } from "k6/metrics";

const GATEWAY_URL = (__ENV.GATEWAY_URL || "http://localhost:8080").replace(/\/+$/, "");
const QUANTIDADE = parseInt(__ENV.QUANTIDADE || "20", 10);
const PASTA_VIDEOS = __ENV.PASTA_VIDEOS || "./videos"; // relativa a este script
const TIMEOUT_MIN = parseInt(__ENV.TIMEOUT_MIN || "15", 10);
const INTERVALO_S = parseFloat(__ENV.INTERVALO_S || "5");
const ENVIO_MAX_MIN = parseInt(__ENV.ENVIO_MAX_MIN || "15", 10); // tempo máximo para registrar+enviar todos
const JANELA_REGISTRO_S = parseInt(__ENV.JANELA_REGISTRO_S || "120", 10); // espera pelos registros antes de fechar o alvo
const ESPERA_429_S = parseInt(__ENV.ESPERA_429_S || "61", 10);
const ESTADOS_FINAIS = ["CONCLUIDO", "FALHOU", "EXPIRADO"];

const resposta5xx = new Rate("resposta_5xx");
const videosConcluidos = new Counter("videos_concluidos");
const videosFalhos = new Counter("videos_falhos");
const videosNaoConcluidos = new Counter("videos_nao_concluidos");
const tempoUltimoPronto = new Gauge("tempo_ate_ultimo_pronto_ms");

export const options = {
  setupTimeout: "5m", // o retry de 429 no login dorme 61 s
  teardownTimeout: "2m",
  scenarios: {
    envio: { executor: "per-vu-iterations", exec: "enviar", vus: QUANTIDADE, iterations: 1, maxDuration: `${ENVIO_MAX_MIN}m` },
    acompanhamento: { executor: "per-vu-iterations", exec: "acompanhar", vus: 1, iterations: 1, maxDuration: `${TIMEOUT_MIN + 1}m` },
  },
  thresholds: {
    checks: ["rate==1"],
    resposta_5xx: ["rate==0"],
    videos_falhos: ["count==0"],
    videos_nao_concluidos: ["count==0"],
  },
};

// Um arquivo por VU, lido na fase init (único lugar onde open() é permitido). O k6 exige que todo
// arquivo seja aberto antes no VU 0 (init do setup), que o compartilha com os demais VUs sem copiar;
// o índice dá a volta (módulo) para não depender de quais ids de VU cada cenário recebe.
const nomeDe = (indice) => `video-${String((indice % QUANTIDADE) + 1).padStart(2, "0")}.mp4`;
const abrir = (nome) => open(`${PASTA_VIDEOS}/${nome}`, "b");
if (__VU === 0) for (let i = 0; i < QUANTIDADE; i++) abrir(nomeDe(i));
const nomeArquivo = nomeDe(Math.max(__VU, 1) - 1);
const arquivo = abrir(nomeArquivo);

function registrar5xx(res) {
  resposta5xx.add(res.status >= 500);
  check(res, { "nenhuma requisição 5xx": (r) => r.status < 500 });
}

function json(res) {
  try { return res.json(); } catch (_) { return null; }
}

const cabecalhos = (token) => ({ headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" } });

export function setup() {
  const email = `carga+${Date.now()}@fiapx.local`;
  const senha = "Carga#12345678";
  const cadastro = http.post(`${GATEWAY_URL}/api/auth/cadastro`,
    JSON.stringify({ nome: "Usuario de Carga", email, senha }), { headers: { "Content-Type": "application/json" } });
  registrar5xx(cadastro);
  if (!check(cadastro, { "cadastro 201": (r) => r.status === 201 })) throw new Error(`cadastro falhou: ${cadastro.status} ${cadastro.body}`);

  // Login com limite de 5/min por IP+e-mail: uma única chamada aqui; se tomar 429, espera e tenta de novo (máx. 3).
  let token = null;
  for (let t = 0; t < 3 && !token; t++) {
    const login = http.post(`${GATEWAY_URL}/api/auth/login`, JSON.stringify({ email, senha }), { headers: { "Content-Type": "application/json" } });
    registrar5xx(login);
    if (login.status === 429) { console.warn(`login 429; aguardando ${ESPERA_429_S}s`); sleep(ESPERA_429_S); continue; }
    if (!check(login, { "login 200": (r) => r.status === 200 })) break;
    token = json(login).accessToken;
  }
  if (!token) {
    // Sem token não dá para chamar DELETE /api/auth/me: o usuário cadastrado ficaria órfão.
    console.error(`LIMPEZA MANUAL: login falhou após o cadastro. Usuário ${email} (senha ${senha}) ficou no ambiente: ` +
      `faça login com ele e chame DELETE ${GATEWAY_URL}/api/auth/me.`);
    throw new Error("login falhou");
  }
  console.log(`usuário de carga: ${email}`);
  return { email, token, inicio: Date.now() };
}

export function enviar(dados) {
  const corpo = { nomeArquivo, tamanhoBytes: arquivo.byteLength, contentType: "video/mp4" };
  const reg = http.post(`${GATEWAY_URL}/api/videos`, JSON.stringify(corpo), cabecalhos(dados.token));
  registrar5xx(reg);
  if (!check(reg, { "registro 201": (r) => r.status === 201 })) return;

  const { upload } = json(reg);
  // POST pré-assinado do S3: os campos vêm primeiro e o arquivo é o último campo do multipart.
  const form = Object.assign({}, upload.campos, { file: http.file(arquivo, nomeArquivo, "video/mp4") });
  const res = http.post(upload.url, form);
  registrar5xx(res);
  check(res, { "upload S3 2xx": (r) => r.status >= 200 && r.status < 300 });
}

// Devolve a lista completa ou null (e loga o status HTTP) se alguma página não vier 200.
function listarTodos(token) {
  const itens = [];
  for (let pagina = 1; ; pagina++) {
    const res = http.get(`${GATEWAY_URL}/api/videos?pagina=${pagina}&tamanho=100`, cabecalhos(token));
    registrar5xx(res);
    const corpo = res.status === 200 ? json(res) : null;
    if (!corpo) {
      console.warn(`GET /api/videos → ${res.status}`);
      if (res.status === 429) sleep(2);
      return null;
    }
    itens.push(...corpo.itens);
    if (itens.length >= corpo.total || corpo.itens.length === 0) return itens;
  }
}

export function acompanhar(dados) {
  const inicioPoll = Date.now();
  const limite = inicioPoll + TIMEOUT_MIN * 60 * 1000;
  let lista = null;
  let pronto = false;
  while (Date.now() < limite) {
    sleep(INTERVALO_S);
    const atual = listarTodos(dados.token);
    if (!atual) continue;
    lista = atual;
    // Alvo = vídeos efetivamente registrados (o usuário é novo, então a lista são os registros 201). Espera
    // QUANTIDADE ou, se algum registro falhou, só a janela de registro, sem esperar o timeout inteiro.
    const alvoFechado = lista.length >= QUANTIDADE || Date.now() - inicioPoll >= JANELA_REGISTRO_S * 1000;
    if (alvoFechado && lista.length > 0 && lista.every((v) => ESTADOS_FINAIS.includes(v.status))) { pronto = true; break; }
  }

  lista = lista || [];
  const porStatus = {};
  lista.forEach((v) => { porStatus[v.status] = (porStatus[v.status] || 0) + 1; });
  const concluidos = lista.filter((v) => v.status === "CONCLUIDO").length;
  const falhos = lista.filter((v) => v.status === "FALHOU").length;
  const alvo = Math.max(lista.length, 0);

  videosConcluidos.add(concluidos);
  videosFalhos.add(falhos);
  videosNaoConcluidos.add(Math.max(alvo - concluidos - falhos, 0));
  if (pronto) tempoUltimoPronto.add(Date.now() - dados.inicio);

  check(null, {
    // alvo > 0 e tudo concluído; registro incompleto (< QUANTIDADE) já reprova em "registro 201".
    "todos CONCLUIDO": () => pronto && concluidos === alvo && alvo > 0,
    "nenhum FALHOU": () => falhos === 0,
  });
  console.log(`resultado: ${JSON.stringify(porStatus)} (registrados ${alvo}/${QUANTIDADE}); tempo até o último pronto: ${pronto ? Date.now() - dados.inicio : "timeout"} ms`);
}

export function teardown(dados) {
  const res = http.del(`${GATEWAY_URL}/api/auth/me`, null, cabecalhos(dados.token));
  registrar5xx(res);
  check(res, { "usuário de carga excluído (204)": (r) => r.status === 204 });
  console.log(`DELETE /api/auth/me → ${res.status} (${dados.email})`);
}
