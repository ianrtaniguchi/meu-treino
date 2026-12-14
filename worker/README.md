# Worker do Assistente Meu Treino

O Cloudflare Worker autentica o PWA pelo Firebase. As chamadas de IA usam as chaves do provedor em secrets do Worker.

## Modelos e autenticação

- **Groq** atende `/chat` e `/transcribe` com `GROQ_API_KEY`. No chat, `GROQ_MODEL` usa `openai/gpt-oss-120b` com `GROQ_REASONING_EFFORT = "medium"`. Se o modelo estiver indisponível ou retornar `5xx`, o fallback padrão é `openai/gpt-oss-20b`. A transcrição usa `whisper-large-v3-turbo`.
- **Gemini Developer API** usa `GEMINI_API_KEY` e `generateContent` para visão, sugestões e briefing. A resposta do provedor segue o schema JSON de cada fluxo.

| Fluxo | Variável opcional em `wrangler.toml` |
| --- | --- |
| `POST /analyze-meal` | `GEMINI_MEAL_MODEL` |
| `POST /analyze-faculty-schedule` | `GEMINI_FACULTY_SCHEDULE_MODEL` |
| `POST /analyze-assistant-photo` | `GEMINI_ASSISTANT_PHOTO_MODEL` |
| `POST /suggestions` | `GEMINI_SUGGESTIONS_MODEL` |
| Briefing matinal | `GEMINI_BRIEFING_MODEL` |

Todos os fluxos Gemini usam `gemini-3.5-flash-lite` por padrão. O cron extrai o texto do JSON e envia a notificação no formato habitual. Em caso de falha do Gemini ou ausência de chave, o briefing usa o resumo determinístico.

- Para as rotas privadas, envie `Authorization: Bearer <Firebase ID Token>`. O Worker valida o JWT RS256, a origem em `ALLOWED_ORIGINS` e o UID em `ALLOWED_UIDS`.
- `POST /chat` aceita JSON de até **64 KB** e limita `max_tokens` a **2.048** por requisição. O Worker seleciona o modelo. O limite por UID é de **20 requisições/minuto** por padrão.

## Fotos e sugestões contextuais do Assistente

- `POST /analyze-assistant-photo` recebe `{ "image": "data:image/jpeg;base64,...", "text": "..." }`, exige Firebase ID Token e aplica a cota diária já usada pelas análises de foto (30 para o proprietário e 10 para contas secundárias). A resposta contém somente uma proposta validada de refeição, gasto, evento ou uma indicação de que a imagem não pôde ser interpretada; o app só grava a proposta depois da confirmação explícita. Gastos e Agenda são restritos ao `OWNER_UID`. Imagens não são armazenadas pelo Worker nem adicionadas ao histórico local. Para recibos, nunca envie números de cartão, CPF ou dados bancários no texto opcional; a resposta exclui OCR bruto e campos identificadores.
- `POST /suggestions` recebe contexto agregado do dia (`timeOfDay`, `workoutLogged` e `mealsLogged`), mais contagens de prazos/gastos somente para o proprietário. O Worker valida e limita esses campos e mantém sugestões em cache curto por UID e horário; não envie nomes, notas, valores de compra ou outros dados pessoais.
- Essas rotas seguem a autenticação, allowlist de UIDs e CORS configurados acima. Após alterações nessas rotas, publique o Worker a partir desta pasta com `npm run deploy`.

## Login do AVA

- `POST /moodle/token` recebe `{ "baseUrl": "...", "username": "...", "password": "..." }` depois da mesma autenticação Firebase, allowlist `ALLOWED_UIDS` e validação CORS das rotas privadas.
- O Worker aceita somente HTTPS em subdomínios `.ifes.edu.br`, chama `/login/token.php` com `service=moodle_mobile_app` e `redirect: "manual"`, e responde sucesso com apenas `{ "token": "..." }`. Redirects são recusados; erros não incluem credenciais ou mensagens do Moodle.
- O limite é de cinco tentativas por usuário AVA em uma janela móvel de uma hora. A chave do Durable Object é o SHA-256 do nome de usuário normalizado; o SQLite guarda somente horários das tentativas, nunca usuário ou senha. A classe SQLite é provisionada pela migration `new_sqlite_classes` no `wrangler.toml`.
- No app, somente o token fica em `localStorage` neste aparelho; nome de usuário e senha são transitórios, não entram em backup, snapshots ou sincronização. O formulário apaga a senha após cada resposta.

## Passo a Passo de Configuração e Deploy

### 1. Cadastrar os secrets dos provedores

Crie as chaves no [Google AI Studio](https://aistudio.google.com/api-keys) e no [console da Groq](https://console.groq.com/keys). Na pasta `worker/`, configure os secrets e cole cada chave quando o Wrangler solicitar.

```bash
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put GROQ_API_KEY
```

A chave do Groq já cadastrada no Worker pode ser reutilizada. Use `FCM_SERVICE_ACCOUNT` para habilitar as notificações do briefing.

### 2. Publicar as regras do Firestore

No arquivo [`firestore.rules`](../firestore.rules), confira as permissões de sincronização e publique as regras em **Firebase Console → Firestore Database → Rules**. O documento raiz de cada usuário tem leitura restrita ao dono e escrita bloqueada para clientes. A sincronização usa as subcoleções.

### 3. Configurar o UID no `wrangler.toml`

Em [`wrangler.toml`](wrangler.toml), use o UID do Firebase Authentication em `OWNER_UID` e inclua-o na lista `ALLOWED_UIDS`.

### 4. Publicar o Worker

A partir de `worker/`, execute `npm ci` para instalar as dependências e `npx wrangler login` para autenticar se necessário. Com os secrets configurados, rode `npm run deploy`.

### 5. Configurar a URL final no App
Copie a URL exibida ao final do `npx wrangler deploy` (ex.: `https://meu-treino-assistant.SEU-SUBDOMINIO.workers.dev`) e atualize `ASSISTANT_WORKER_URL` em [`src/assistantConfig.ts`](../src/assistantConfig.ts).

## Publicações com Zernio

O proprietário pode abrir **Config → publicações · Zernio** para listar contas conectadas e salvar rascunhos ou agendar posts de texto. A integração aceita contas ativas de X, Bluesky, Threads, LinkedIn, Facebook e Telegram. A data do formulário usa o fuso do dispositivo e o agendamento exige confirmação.

1. Conecte as contas sociais no [painel da Zernio](https://zernio.com/dashboard). Use uma [chave de API](https://docs.zernio.com/api-keys/create-api-key) com permissão de leitura e escrita nos perfis das contas a usar.
2. Para desenvolvimento local, defina `ZERNIO_API_KEY` no arquivo ignorado pelo Git `worker/.dev.vars` e inicie o Worker com `npm run dev` a partir de `worker/`. Configure a URL do Worker local em `src/assistantConfig.ts` enquanto testa.
3. Para produção, cadastre `ZERNIO_API_KEY` como secret do Worker na Cloudflare e publique a versão que inclui a integração. A chave fica no Worker e o app envia seu token do Firebase.
4. Em **Config**, use **carregar contas conectadas** para verificar a configuração com uma leitura. Para testar o envio sem agendar uma publicação, selecione **Rascunho**.

As rotas privadas são `GET /zernio/accounts` e `POST /zernio/posts`. A segunda recebe `accountId`, `content`, `requestId` (UUID reutilizado em novas tentativas da mesma operação) e `scheduledFor` opcional em formato UTC gerado por `Date.toISOString()`. O agendamento requer pelo menos dois minutos de antecedência. Sem `scheduledFor`, o Worker salva um rascunho.

## Rodar testes localmente

```bash
npm test
```

## Contexto adaptativo do Hub-IA

O protocolo `adaptive_context` (v1) é usado pela PWA no chat em nuvem de Mita e Jarvis para o proprietário. O Worker valida o protocolo, o UID e a persona resolvida antes de aplicar o piloto. Clientes sem o protocolo e o modo LM Studio mantêm os fluxos existentes. Em uma eventual publicação, atualizar o Worker antes da PWA, pois versões anteriores do Worker rejeitam campos novos.

- `shared/assistant-context.ts` centraliza os domínios, a seleção de ferramentas, os limites e os perfis de orçamento. A classificação combina ação, assunto, intenção pessoal, sinais afetivos e referências a mensagens anteriores. É heurística e usa estimativas de tokens sem dependências adicionais.
- A PWA mantém o histórico original e filtra contexto local e financeiro pelas regras existentes. O Worker monta a entrada do provedor e mantém a identidade integral da persona separada das regras operacionais. Memórias selecionadas entram como referências JSON no pedido atual. Resultados ficam no papel de ferramenta. Quando uma coleção excede o orçamento, o resultado preserva agregados que cabem e marca amostras e omissões.
- Uma geração pode solicitar expansão de leitura pelo marcador exato `[[HUB_NEED_READ:dominio]]`. A expansão só acrescenta leituras comuns autorizadas, na primeira rodada e uma única vez. Domínios sensíveis exigem sinais explícitos no pedido. Se faltar contexto depois disso, o fluxo pede esclarecimento. Nenhuma chamada de classificação é obrigatória.
- O piloto usa o executor já existente na PWA. Ferramentas do Worker continuam passando por suas ações autenticadas. Rascunhos, confirmações, permissões e transporte continuam nas camadas existentes. Resultados de argumentos idênticos são reaproveitados no turno. Escritas já tentadas são guardadas em memória na aba para o retry manual do mesmo turno, inclusive quando o resultado é incerto. A proteção é local, limitada e não equivale a idempotência durável após recarregar a página.
- O teto do piloto é de três rodadas com ferramentas, uma síntese e até oito tentativas contabilizadas de provedor na sequência negociada. A síntese dispensa esquemas. O prefixo de identidade e regras é determinístico. Contexto variável fica depois dele, e a reutilização depende do cache do provedor.
- `chat_context` informa perfil, domínios e estimativas por bloco. `chat_provider` correlaciona contagens retornadas pelo provedor, cache, latência, modelo e quantidade de ferramentas oferecidas. `chat_tool_execution` informa apenas nomes conhecidos, estados e quantidade reportados pela PWA na rodada seguinte. Cada tentativa de conversa usa um identificador aleatório. Uma execução feita antes de a conexão cair pode ficar sem registro. Esses eventos não contêm texto da conversa, valores de argumentos, resultados ou UID.

Para expandir o piloto, atualizar a configuração central e validar a seleção por domínio, a recuperação, o isolamento e o protocolo de ferramentas do modelo. Compare tokens brutos, tokens fora do cache, rodadas e qualidade em amostras equivalentes. As estimativas por bloco e o uso real do provedor são medidas distintas.
