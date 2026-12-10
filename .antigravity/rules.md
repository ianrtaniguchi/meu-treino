# Regras Persistentes do Repositório (`meu-treino`)

Estas regras aplicam-se a toda alteração feita neste repositório por agentes locais (Antigravity / `agy`) ou remotos.

## 1. Validação Obrigatória Antes de Deploy e Git

Antes de publicar ou versionar qualquer mudança, valide os pacotes afetados:

- **Quando houver alterações em `worker/`**:
  - Execute `npm run typecheck` e `npm test` dentro de `worker/`.
- **Quando houver alterações no frontend/raiz (`src/`, `tests/`, scripts de build ou regras)**:
  - Execute `npm test` e `npm run build` na raiz do repositório.
- Não faça deploy nem commit se houver falhas de typecheck, build ou testes.

## 2. Deploy Automático do Cloudflare Worker

Após concluir e validar qualquer alteração que modifique arquivos em `worker/`:

1. Acesse o diretório `worker/`.
2. Execute `npx wrangler deploy`.
3. Confirme que o deploy concluiu sem erros e registre a URL/versão publicada no resumo final.

## 3. Segurança de Credenciais

- **Nunca** versione chaves de API, tokens, arquivos `.env*` (exceto `.env.example`) ou JSONs de Service Account do Firebase (`*service-account*.json`, `*firebase-adminsdk*.json`, `*firebase-pc-agent*.json`).
- Segredos do Worker devem ser gerenciados apenas via `npx wrangler secret put <NOME>` dentro de `worker/`.

## 4. Commit Semântico e Push Automático

Após concluir todas as alterações validadas por testes/typecheck (e o deploy do Worker, quando aplicável), finalize automaticamente o ciclo Git **sem pedir confirmação intermediária**:

1. Verifique `git status` para confirmar que nenhum arquivo sensível ou temporário indevido será incluído.
2. Execute `git add -A`.
3. Crie um commit seguindo **Conventional Commits** (ex.: `feat(agent): ...`, `fix(worker): ...`, `chore(scripts): ...`).
4. Execute `git push` na branch ativa (`git push origin HEAD`).

## 5. Portal de Dados Abertos do Governo do ES (`https://dados.es.gov.br/`)

Sempre que uma tarefa envolver dados públicos, serviços estaduais, mobilidade/Ceturb, educação (SEDU), saúde (SESA), finanças públicas/transparência (SEFAZ/SECONT), segurança, meio ambiente, licitações ou indicadores dos municípios capixabas, saiba que o catálogo oficial CKAN v3 está disponível sem autenticação:

- **Busca de conjuntos:** `GET https://dados.es.gov.br/api/3/action/package_search?q=<termo>&fq=groups:<grupo>&rows=10`
- **Detalhes e recursos de um conjunto:** `GET https://dados.es.gov.br/api/3/action/package_show?id=<slug-ou-id>`
- **Consulta tabular (DataStore):** `GET https://dados.es.gov.br/api/3/action/datastore_search?resource_id=<id>&q=<termo>&limit=20`
- **Metadados/URL de arquivo estático (CSV/JSON):** `GET https://dados.es.gov.br/api/3/action/resource_show?id=<id>`
- No Cloudflare Worker (`worker/src/dadosEs.ts`), as personas do assistente possuem as ferramentas `search_dados_es` e `query_dados_es_resource` para consultar essas bases em tempo real.
