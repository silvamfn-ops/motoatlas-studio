# MotoAtlas Studio — Layout Split-Screen & Gaveta Retrátil

Arquitetura de interface otimizada para ecrãs horizontais (*landscape*) e janelas divididas:

- **`index.html`**: Estrutura semântica *app-shell* sem *scroll* global (`100dvh`).
- **`studio-layout.css`**: Grelha responsiva *Split-Screen* (painel lateral esquerdo com largura fluida `clamp(330px, 31vw, 430px)` + mapa interativo à direita a 100% da altura).
- **`studio-app.js`**: Controlador de navegação entre a vista geral de etapas, o modo de edição focado e a aba retrátil (*accordion*) de acesso rápido às restantes etapas.
