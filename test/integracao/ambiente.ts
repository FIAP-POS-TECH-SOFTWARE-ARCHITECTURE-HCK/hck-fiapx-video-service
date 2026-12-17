// Carregado antes de cada arquivo de integração: sem log da aplicação na saída dos testes (LOG_LEVEL=info para depurar).
process.env.LOG_LEVEL ??= "silent";
