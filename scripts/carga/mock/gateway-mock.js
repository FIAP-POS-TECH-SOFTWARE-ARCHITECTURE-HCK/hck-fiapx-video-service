// Gateway falso para testar carga.js e o preparar-demo.sh sem cluster: cadastro/login/registro/upload/lista/consulta/exclusão.
// node gateway-mock.js  (PORT=8080, MOCK_FALHAR=1 faz o 1º vídeo terminar FALHOU, MOCK_5XX=1 devolve 500 no login,
// MOCK_429=1 devolve 429 no 1º login de cada e-mail; limite de 5/min por e-mail)
const http = require("node:http");
const crypto = require("node:crypto");

const PORT = Number(process.env.PORT || 8080);
const FALHAR = process.env.MOCK_FALHAR === "1";
const TEMPO_FILA_MS = 1500, TEMPO_PROC_MS = 3000;
const usuarios = new Map(); // email -> {id, senha, excluido}
const tokens = new Map(); // token -> usuarioId
const videos = new Map(); // id -> {usuarioId, nome, status, uploadEm, falha}
const excluidos = [];
const jaTomou429 = new Set(); // MOCK_429: e-mails que já levaram o 429 forçado
const tentativas = new Map(); // email -> instantes dos logins (janela de 60 s)

const enviar = (res, status, corpo) => {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(corpo === undefined ? "" : JSON.stringify(corpo));
};
const ler = (req) => new Promise((ok) => { const c = []; req.on("data", (d) => c.push(d)); req.on("end", () => ok(Buffer.concat(c))); });
const usuarioDe = (req) => {
  const id = tokens.get((req.headers.authorization || "").replace("Bearer ", ""));
  return id && [...usuarios.values()].find((u) => u.id === id && !u.excluido) ? id : null;
};
const statusDe = (v) => {
  if (!v.uploadEm) return "AGUARDANDO_UPLOAD";
  const dt = Date.now() - v.uploadEm;
  if (dt < TEMPO_FILA_MS) return "NA_FILA";
  if (dt < TEMPO_FILA_MS + TEMPO_PROC_MS) return "PROCESSANDO";
  return v.falha ? "FALHOU" : "CONCLUIDO";
};

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const corpoBruto = await ler(req);
  const corpo = () => { try { return JSON.parse(corpoBruto.toString()); } catch { return {}; } };
  const rota = `${req.method} ${url.pathname}`;

  if (rota === "POST /api/auth/cadastro") {
    const d = corpo();
    if (usuarios.has(d.email)) return enviar(res, 409, { codigo: "EMAIL_JA_CADASTRADO" });
    const u = { id: crypto.randomUUID(), senha: d.senha, excluido: false };
    usuarios.set(d.email, u);
    return enviar(res, 201, { id: u.id, nome: d.nome, email: d.email });
  }
  if (rota === "POST /api/auth/login") {
    if (process.env.MOCK_5XX === "1") return enviar(res, 500, { codigo: "ERRO_INTERNO" });
    const d0 = corpo(), agora = Date.now();
    const recentes = (tentativas.get(d0.email) || []).filter((t) => agora - t < 60_000);
    if ((process.env.MOCK_429 === "1" && !jaTomou429.has(d0.email)) || recentes.length >= 5) { // limite por e-mail, como o gateway
      jaTomou429.add(d0.email);
      tentativas.set(d0.email, [...recentes, agora].slice(-5));
      return enviar(res, 429, { codigo: "MUITAS_TENTATIVAS" });
    }
    tentativas.set(d0.email, [...recentes, agora]);
    const d = corpo(), u = usuarios.get(d.email);
    if (!u || u.excluido || u.senha !== d.senha) return enviar(res, 401, { codigo: "CREDENCIAIS_INVALIDAS" });
    const t = crypto.randomUUID();
    tokens.set(t, u.id);
    return enviar(res, 200, { accessToken: t, tokenType: "Bearer", expiresIn: 3600 });
  }
  if (rota === "DELETE /api/auth/me") {
    const id = usuarioDe(req);
    if (!id) return enviar(res, 401, { codigo: "NAO_AUTORIZADO" });
    [...usuarios.values()].find((u) => u.id === id).excluido = true;
    for (const [vid, v] of videos) if (v.usuarioId === id) videos.delete(vid);
    excluidos.push(id);
    return enviar(res, 204);
  }
  if (rota === "POST /api/videos") {
    const id = usuarioDe(req);
    if (!id) return enviar(res, 401, { codigo: "NAO_AUTORIZADO" });
    const d = corpo();
    if (!/\.mp4$/.test(d.nomeArquivo || "") || !(d.tamanhoBytes > 0) || !String(d.contentType).startsWith("video/")) return enviar(res, 400, { codigo: "EXTENSAO_NAO_SUPORTADA" });
    const vid = crypto.randomUUID();
    videos.set(vid, { usuarioId: id, nome: d.nomeArquivo, tamanho: d.tamanhoBytes, uploadEm: null, falha: FALHAR && videos.size === 0 });
    return enviar(res, 201, { videoId: vid, status: "AGUARDANDO_UPLOAD", upload: { url: `http://${req.headers.host}/s3/bucket`, campos: { key: `videos/${vid}`, "Content-Type": "video/mp4", policy: "x" } } });
  }
  if (rota === "POST /s3/bucket") {
    const txt = corpoBruto.toString("latin1");
    const chave = /name="key"\r\n\r\n([^\r]+)/.exec(txt);
    const temArquivo = /name="file"; filename="[^"]+"/.test(txt);
    const v = chave && videos.get(chave[1].replace("videos/", ""));
    if (!v || !temArquivo || corpoBruto.length < 1000) return enviar(res, 400, { erro: "multipart inválido" });
    v.uploadEm = Date.now();
    return enviar(res, 204);
  }
  if (rota === "GET /api/videos") {
    const id = usuarioDe(req);
    if (!id) return enviar(res, 401, { codigo: "NAO_AUTORIZADO" });
    const itens = [...videos].filter(([, v]) => v.usuarioId === id).map(([vid, v]) => {
      const status = statusDe(v);
      return { id: vid, nomeArquivo: v.nome, status, tamanhoBytes: v.tamanho, quantidadeFrames: status === "CONCLUIDO" ? 30 : null, criadoEm: new Date().toISOString(), atualizadoEm: new Date().toISOString(), erro: status === "FALHOU" ? { codigo: "ERRO_FFMPEG", motivo: "mock" } : null };
    });
    const tamanho = Number(url.searchParams.get("tamanho") || 20), pagina = Number(url.searchParams.get("pagina") || 1);
    return enviar(res, 200, { itens: itens.slice((pagina - 1) * tamanho, pagina * tamanho), pagina, tamanho, total: itens.length });
  }
  const porId = /^GET \/api\/videos\/([0-9a-f-]{36})$/.exec(rota);
  if (porId) {
    const id = usuarioDe(req);
    if (!id) return enviar(res, 401, { codigo: "NAO_AUTORIZADO" });
    const v = videos.get(porId[1]);
    if (!v || v.usuarioId !== id) return enviar(res, 404, { codigo: "VIDEO_NAO_ENCONTRADO" });
    return enviar(res, 200, { id: porId[1], nomeArquivo: v.nome, status: statusDe(v), tamanhoBytes: v.tamanho });
  }
  if (rota === "GET /__estado") return enviar(res, 200, { excluidos, usuariosAtivos: [...usuarios.values()].filter((u) => !u.excluido).length, videos: videos.size });
  enviar(res, 404, { codigo: "NAO_ENCONTRADO" });
}).listen(PORT, () => console.log(`gateway mock em :${PORT}`));
