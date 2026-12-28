// Service worker mínimo: só existe para o Android oferecer "Instalar app"
// (ícone próprio na tela inicial). Não guarda nada em cache: tudo vem
// sempre da internet, então o site e os dados nunca ficam desatualizados.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", () => {});
