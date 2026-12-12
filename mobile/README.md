# Meu Treino para iOS

O app usa Expo Router, SQLite e o projeto Firebase já usado pelo Meu Treino. O bundle identifier é `dev.taniguchi.meutreino`. A tela inicial padrão é Hoje. O Assistente pode ser escolhido em Configurações.

Os tokens de cores, medidas e movimento são gerados por `node mobile/scripts/generate-theme.mjs` a partir de `src/styles/tokens.css`. As fontes locais em `mobile/assets/fonts` são instâncias TTF latinas dos mesmos pacotes Fontsource usados no PWA. Newsreader usa a variante Standard. Veja as licenças OFL junto às fontes.

## Build e instalação

1. Use o workflow **Build iOS for SideStore** na branch `codex/meu-treino-ios`.
2. Baixe o artefato **Meu-Treino-iOS**. Extraia o ZIP para encontrar `Meu-Treino-iOS.ipa` e o SHA-256.
3. No iPhone, com SideStore preparado, conecte ao Wi-Fi e ligue o LocalDevVPN.
4. Abra **SideStore → My Apps → +** e escolha o IPA. O SideStore assina o app com sua conta Apple. Confirme que o prazo de renovação aparece em My Apps.

O build inclui o bundle JavaScript e pode abrir longe do computador. O app usa rede para autenticação, sincronização e serviços externos. O workflow lê o cliente público Google iOS de `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID` em Actions Variables. `EXPO_PUBLIC_ASSISTANT_WORKER_URL` é uma substituição opcional do endpoint existente.

## Verificação

Com Node 24, instale as dependências da raiz e de `mobile` usando `npm ci`. Em `mobile`, rode `npm run typecheck`, `npm test` e `npx expo export --platform ios --output-dir out`. A CI gera o IPA de dispositivo. Teste login Google, sincronização, chat, teclado, anexos e Face ID no iPhone depois de assinar pelo SideStore.

A versão de iOS usa a mesma coleção `users/{uid}/records`, backup JSON v6 e login Firebase. Use arquivos fictícios para testar substituição ou restauração antes de importar seus registros. O push remoto continua sendo um recurso da versão web. O iOS usa notificações locais para prazos quando concedidas.

A extensão de desktop do Q-Acadêmico pode alimentar o cache sincronizado. A sincronização do AVA usa o Worker e guarda o token do Moodle no Keychain. O Assistente, os dados de transporte ao vivo e a Zernio dependem das integrações configuradas no Worker.

O PWA é publicado pelo workflow existente quando a `main` muda. O workflow iOS nesta branch só empacota e entrega o binário pelo Actions.
