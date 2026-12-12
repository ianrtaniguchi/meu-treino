# Design System do Meu Treino

A interface combina títulos editoriais em Newsreader, leitura em Inter e detalhes técnicos em JetBrains Mono. O heatmap, a statusline de Treino e a esfera central do Assistente preservam a identidade do app. Inter e Newsreader são fontes locais pré-armazenadas pelo service worker no build.

## Tokens e temas

A fonte de valores é src/styles/tokens.css. Use tokens por função.

| Papel | Token ou padrão | Aplicação |
|---|---|---|
| Fundo e superfícies | --bg, --surface, --surface2 | Página, cartão e superfície secundária |
| Texto e separação | --text, --muted, --muted-dim, --border | Conteúdo, metadados, texto terciário e divisores |
| Acento e feedback | --accent, --accent-text, --on-accent, --amber, --red-text | Seleção, valor relevante, texto sobre acento, aviso e erro |
| Espaçamento | --space-1, --space-2, --space-3, --space-4, --space-6, --space-8 | 4, 8, 12, 16, 24 e 32 px. Os aliases xs, sm, md e lg usam os quatro primeiros valores. |
| Formas | --radius-sm, --radius-md, --radius-lg, --radius-pill | 8, 10 e 14 px, com cápsula para status ou navegação |
| Controles | --touch-target, --icon-size, --focus-ring | 44 px de alvo, ícone de 20 px e contorno de 2 px |
| Tipografia | --serif, --sans, --mono, --font-small, --font-control | Títulos, leitura, dados técnicos, texto auxiliar de 13 px e campos de 16 px |
| Movimento | --motion-fast, --motion-standard, --motion-ease | 150 ms para resposta imediata e 220 ms para mudanças de superfície. Respeitar movimento reduzido. |
| Larguras | --content-reading, --content-settings, --content-dashboard, --content-workspace, --content-dialog | 680, 780, 960, 1120 e 580 px antes de considerar a largura disponível |
| PWA | --sat, --sab, --sal, --sar | O shell aplica o inset superior e a navegação aplica o inferior. As áreas de leitura e os diálogos respeitam os insets laterais. |

Obsidian usa base #0b0d11 e acento #b89b5e. Editorial usa base #f5f4f0 e acento #8c6d32. Quartzo usa base #faf2f5 e acento de seleção #ad5270. As variantes de texto, fundo e borda de cada tema estão declaradas no CSS. Ao escolher um acento textual, valide a relação com a superfície usada. A referência é 4,5:1 para texto normal e 3:1 para ícones essenciais, contornos de foco e indicadores de estado.

## Componentes e estados

| Componente | Uso |
|---|---|
| PromptTitle | Título da rota, ações no cabeçalho e navegação entre Treino, Dieta e Corpo quando disponível |
| Field | Campo com rótulo, tipo, modo de teclado e preenchimento automático apropriados |
| Seg | Seleção curta de conteúdo em uma mesma tela. Use estado selecionado acessível. Preserve o padrão visual escolhido para a função. |
| Sheet e ModalLayer | Sheet para edição e primeiro login. ModalLayer oferece a base nativa para folhas, confirmações e tela de bloqueio. Mantenha títulos ou nomes acessíveis e trate Escape de acordo com a existência de cancelamento. |
| IconButton | Ação compacta com ícone, nome acessível e alvo de toque de 44 px. Use aria-pressed em ações de alternância, como favoritar. |
| Cartão, lista e estado vazio | Use card para uma tarefa ou conjunto de conteúdos. Use item para linhas repetidas e empty-state junto à seção correspondente. Em uma linha, combine texto, metadado e ações com quebra previsível. |
| Toast e feedback de formulário | Toast para resultado breve. Use mensagem inline com role=alert quando um erro exige correção sem sair do diálogo. |

O estado atual de navegação usa aria-current. A seleção de abas, alternâncias e temas precisa de um sinal visual e semântico. Use disabled para ações indisponíveis, mantenha os estados de confirmação e indique carregamento em operações assíncronas.

## Composição e validação

- Use coluna de leitura para conversa e formulários. Use largura de painel em Hoje e Treino. A partir de 640 px, as duas colunas de Hoje mantêm a ordem de leitura. A partir de 900 px, mapa e painel de Transporte podem ficar lado a lado.
- Em mobile, empilhe seções e deixe a ação principal perto do conteúdo relacionado. O shell reserva uma linha real para a navegação. No Assistente, cabeçalho e compositor ficam no fluxo e a conversa ocupa a linha flexível com rolagem própria. Em tela estreita, permita quebra antes de reduzir o texto.
- Preserve a saudação pós-login e pós-desbloqueio, seguida do diálogo ou trava relevante. A tela de Gastos exige seu desbloqueio próprio mesmo depois da trava global. Ambos são estados distintos que merecem captura.
- Exemplos de implementação estão em src/tabs/Hoje.tsx, src/components/FirstLoginPrompt.tsx, src/components/onibus/LinesSchedulesView.tsx e src/styles/module-layouts.css. Para as checagens de entrega, consulte AGENTS.md.

## Regressão visual

Instale Chromium e WebKit com `npx playwright install chromium webkit`. Gere o build com `npm run build` e rode `npm run test:visual`. As capturas são gravadas em `visual-results/` ou no diretório escolhido em `VISUAL_OUTPUT`. Use `VISUAL_REFERENCE` para comparar com capturas aprovadas produzidas no mesmo sistema e na mesma versão dos navegadores. A suíte usa contas e respostas fictícias, simula insets e teclado via VisualViewport e valida a geometria de cada rota e a recarga offline do build.
