# Rastro — rastreamento first-party para o seu site

Identificação de dispositivo, antifraude/antibot, analytics de funil e replay de sessão, num só pacote e **sem nenhuma dependência** (só Node.js 22.5 ou superior, que já traz SQLite).

## Rodar a demonstração

```bash
cd rastro
npm start            # ou: node --no-warnings server.js
```

O terminal mostra três endereços:

- **Loja demo**: http://127.0.0.1:8080/loja/ — navegue, adicione ao carrinho, pague (dados fictícios), entre na conta.
- **Painel**: http://127.0.0.1:8080/painel/ — entre com o token exibido no terminal (salvo em `data/admin-token.txt`).
- O selo preto no canto da loja mostra, ao vivo, o que o Rastro sabe sobre você.

Experimentos que valem a pena:
1. Navegue pela loja, depois **apague cookies e dados do site** e volte: você é reconhecido pelo fingerprint ("Reconhecidos sem cookie").
2. Entre com 3 e-mails diferentes em "Minha conta" e vá ao pagamento: o risco sobe por "várias contas no mesmo dispositivo".
3. Abra a loja com Selenium/Puppeteer/Playwright: risco 100, pagamento bloqueado.
4. Aceite "Gravação de sessão", faça uma compra e assista no painel em **Sessões → ▶ Assistir**. Campos aparecem mascarados.

## Instalar no seu site

```html
<script src="https://SEU-SERVIDOR/rastro.js"
        data-endpoint="https://SEU-SERVIDOR/r"
        data-site="minha-loja"
        data-policy="/privacidade"
        async></script>
```

Atributos opcionais: `data-banner="off"` (se você já tem um banner de cookies e chamará `Rastro.consent.set`), `data-replay-sample="0.2"` (grava 20% das sessões), `data-debug="1"`.

### API

```js
// antes do SDK carregar (fila)
window.rastroq = window.rastroq || [];
rastroq.push(['track', 'view_item', { id: 'SKU1', price: 99.9 }]);

// depois de carregado
Rastro.track('add_to_cart', { id: 'SKU1', value: 99.9 });
Rastro.track('purchase', { value: 199.8, orderId: 'A123' });  // conta como conversão e receita
Rastro.identify('id-do-usuario', { email: 'a@b.com' });         // o e-mail vira SHA-256 no navegador
Rastro.logout();
const r = await Rastro.risk({ action: 'checkout', amount: 199.8 });
// r = { score: 0–100, level: 'baixo'|'médio'|'alto', decision, reasons: [...] }
const v = await Rastro.visitor(); // { deviceId, sessionId, userId, method }
Rastro.consent.open();            // reabre o banner
Rastro.consent.set({ analytics: true, replay: false });
```

Eventos automáticos: `page_view` (inclusive em SPA), `click` (seletor, texto, posição), `scroll` (25/50/75/90%), `form_start`, `form_submit` (só nomes dos campos), `rage_click`, `js_error`, `page_leave` (tempo ativo, rolagem e biometria). Elementos com `data-rastro-event="nome"` e `data-rastro-props='{"k":"v"}'` disparam eventos sem código. Elementos com `data-rastro-mask` ficam mascarados no replay.

**Importante:** a decisão de risco deve ser tomada no **seu servidor**. Consulte o risco da sessão antes de aprovar o pagamento, porque um fraudador pode ignorar a resposta no navegador.

## Como funciona

**Identificação do dispositivo** (`lib/match.js`), em cascata:
1. Cookie `HttpOnly` definido pelo servidor (scripts não leem nem apagam).
2. ID salvo em cookie, localStorage, sessionStorage, IndexedDB e `window.name`. Se um sobreviver, os outros são regravados.
3. Hash estável do fingerprint (canvas, WebGL, GPU, áudio, fontes, hardware, fuso, idiomas, codecs, matemática).
4. Correspondência aproximada ponderada (limiar de 82%) entre aparelhos da mesma plataforma, fuso e família de navegador. Isso tolera atualização do navegador, fonte nova ou troca de idioma.

**Motor de risco** (`lib/risk.js`): regras explicáveis com peso e motivo em português.
- **Automação:** webdriver, headless, variáveis de Selenium/Puppeteer/Playwright, GPU por software.
- **Falsificação:** APIs adulteradas, divergência entre página e Worker, user agent HTTP diferente do JavaScript, tela falsificada.
- **Identidade e velocidade:** várias contas por aparelho, aparelho novo para a conta, muitas sessões, muitos aparelhos na mesma faixa de IP.
- **Comportamento:** eventos sintéticos, ação sem nenhuma interação, mouse ou digitação mecânicos, ação rápida demais.

**Replay**: snapshot do DOM sem scripts + eventos de mouse, clique, rolagem, digitação e mudanças. Todo valor de campo vira `•`. Senha, cartão, CVV, CPF/CNPJ e similares viram `••••••`, sem revelar nem o tamanho. O player roda num iframe sem permissão de script.

## Segurança

- Painel com token aleatório, cookie `HttpOnly` + `SameSite=Strict`, comparação em tempo constante e limite de 10 tentativas de login por minuto.
- Limite de requisições por IP, tamanho máximo de corpo e validação de todos os campos.
- Eventos só são aceitos para dispositivos que o servidor conhece.
- CSP estrita no painel e na loja, `X-Frame-Options: DENY`, `nosniff`, e cabeçalho anti-CSRF exigido no DELETE.
- IP guardado só como prefixo (/24) e HMAC com sal secreto.
- Todo dado exibido no painel é escapado.
- Retenção automática: eventos e sessões por 90 dias (`RETENTION_DAYS`), gravações por no máximo 30 dias.

## LGPD

- O banner separa **segurança/antifraude** (sempre ativo; base legal de prevenção à fraude, art. 7º, IX, e art. 11, II, "g") de **estatísticas** e **gravação** (consentimento).
- O Global Privacy Control é respeitado: com ele ativo, estatísticas vêm desmarcadas.
- No painel, cada dispositivo tem **Exportar dados** (acesso e portabilidade) e **Apagar tudo** (eliminação).
- Há um modelo de política em `public/loja/privacidade.html`. Adapte-o com seu jurídico.

## Produção

| Variável | Padrão | Uso |
|---|---|---|
| `PORT` | 8080 | porta |
| `HOST` | 127.0.0.1 | use `0.0.0.0` atrás de um proxy |
| `TRUST_PROXY` | — | `1` para ler `X-Forwarded-For/Proto` (Nginx, Caddy, Cloudflare) |
| `ALLOWED_ORIGINS` | — | origens extras aceitas, separadas por vírgula |
| `ADMIN_TOKEN` | gerado | token fixo do painel |
| `RETENTION_DAYS` | 90 | retenção |
| `DEMO` | 1 | `0` desativa a loja demo |
| `DATA_DIR` | ./data | onde fica o banco SQLite |

- Use HTTPS.
- O ideal é servir o Rastro **no mesmo domínio** do site (ex.: `site.com/r` via proxy reverso). Assim os cookies são first-party e o cookie `HttpOnly` funciona.
- Em domínio diferente, o reconhecimento continua pelo armazenamento local e pelo fingerprint.
- Faça backup de `data/rastro.db` e não publique a pasta `data/`.
