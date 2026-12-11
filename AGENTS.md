# Instruções para trabalhar no Meu Treino

## Interface

- Leia [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) antes de mudar telas, estados ou componentes. Use os tokens semânticos de src/styles/tokens.css e os componentes existentes de src/components/ui.tsx, src/components/TerminalChrome.tsx e src/components/Icons.tsx.
- Confira os temas Obsidian, Editorial e Quartzo no navegador. Em componentes sobre mapas, vidro ou imagens, meça o contraste na superfície renderizada. Use cores de estado e texto para transmitir seleção, erro ou sucesso.
- Use controles nativos com nomes acessíveis, foco perceptível e alvos de toque de 44 × 44 px nas ações frequentes. Em diálogos, use Sheet ou ModalLayer para conter e restaurar o foco. Preserve os estados de carregamento, vazio, erro e sucesso.
- Considere as safe areas e a reserva da barra inferior quando houver conteúdo fixo. Use as larguras de leitura, painel e conteúdo amplo. Mantenha a ordem de navegação por teclado compatível com a leitura da tela.
- Separe ajustes de apresentação de mudanças em regras, permissões, segurança, persistência e integrações. Use dados locais e fictícios durante validações. Gastos continua protegido após o desbloqueio global. Faculdade e Notícias continuam reservadas à conta proprietária.

## Verificação

- Execute npm test e npm run build. Use npm ci na raiz e no subdiretório worker quando preparar um checkout novo.
- Para alterações visuais, compare no navegador a 390 × 844, 768 × 1024 e 1440 × 900. Use 320 px para verificar controles apertados e textos longos. Confira teclado, hover/toque, foco, movimento reduzido e leitura com zoom conforme o fluxo afetado.
- Para mudanças no acesso, teste primeiro login, usuário visitante e proprietário, cadastro WebAuthn com autenticador virtual, PIN e entrada direta em Gastos com duas travas. Para mudanças no PWA, confira a janela standalone, as safe areas e a recarga offline do build local. Registre quais cenários dependeram de um navegador emulado, dispositivo físico ou serviço externo.
- Publicação em produção requer autorização explícita.
