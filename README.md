# MotoAtlas Studio (v2.12.0)

Aplicação web progressiva (PWA) para planeamento detalhado de viagens e expedições de mota: etapas GPX/KML/KMZ, recálculo rodoviário OSRM, sub-roteiros a pé, cronograma com deteção automática de fuso horário transfronteiriço, fichas culturais assistidas por IA, cofre digital de bilhetes e gestão de comitiva.

## Instalação de Raiz (Novo Projeto Supabase + Novo Repositório GitHub)

### Passo 1: Configurar o Novo Projeto Supabase
1. Cria um novo projeto no [Supabase](https://supabase.com/).
2. Abre o **SQL Editor** no painel do Supabase, cola todo o conteúdo do ficheiro **`supabase-schema.sql`** e clica em **Run**.
   * Este script cria automaticamente as 7 tabelas (`trips`, `stages`, `route_waypoints`, `pois`, `vault_documents`, `accommodations`, `trip_travelers`), índices, regras de segurança (RLS) e o bucket privado de Storage (`mototour-vault`).
3. Vai a **Authentication > Providers > Email** e garante que o login por email/palavra-passe está ativo.
4. Vai a **Project Settings > API** e copia o **Project URL** e a chave **`anon` `public`**.

### Passo 2: Publicar no Novo Repositório GitHub
1. Cria um novo repositório vazio no GitHub (ex.: `motoatlas-studio`).
2. Extrai este `.zip` e carrega **todos os ficheiros e pastas** (incluindo a pasta oculta `.github/` e `.gitignore`) para a raiz do repositório.
3. No GitHub, abre **Settings > Pages**.
4. Em **Build and deployment > Source**, seleciona **GitHub Actions**.
5. Aguarda ~1 minuto até o workflow `.github/workflows/deploy.yml` concluir no separador **Actions**.

### Passo 3: Ligar a App ao Supabase
1. Abre o URL publicado do GitHub Pages.
2. Introduz o **Project URL** e a **Anon Key** copiados no Passo 1 (ficam guardados localmente no browser e podes gerar um *Magic Setup Link* para configurar outros dispositivos com um clique).
3. Cria a tua conta de organizador e começa a planear a primeira viagem.

## Estrutura do Repositório

```text
├── .github/workflows/deploy.yml   # Compilação e deploy automático (Vite -> GitHub Pages)
├── public/                        # Ícone SVG e manifest PWA
├── src/
│   ├── components/
│   │   ├── StageBuilder.jsx               # Mapas Leaflet, GPX/KMZ, OSRM, cronograma e sub-roteiros a pé
│   │   ├── CulturalStudio.jsx             # Fichas culturais e integração IA
│   │   ├── VaultAndStaysStudio.jsx        # Cofre de documentos/QR e alojamentos
│   │   ├── BudgetStudio.jsx               # Orçamento da viagem, combustível e rateio
│   │   └── TravelersAndAccessStudio.jsx   # Comitiva, PIN de privacidade e convites Road/Tour
│   ├── lib/supabase.js            # Cliente Supabase e Magic Setup Links
│   ├── utils/timelineUtils.js     # Cálculos de horários, autonomia e fronteiras PT/ES/Açores
│   ├── App.jsx                    # Navegação, temas e gestão de viagens
│   ├── index.css                  # Estilos e variáveis de tema (Escuro/Claro)
│   └── main.jsx                   # Ponto de entrada React
├── supabase-schema.sql            # Script SQL completo de criação da base de dados e Storage
├── .env.example                   # Exemplo de variáveis de ambiente para dev local
├── .gitignore                     # Exclusões Git
├── index.html                     # HTML principal
├── package.json                   # Dependências (React, Vite, Leaflet, JSZip, Supabase)
└── vite.config.js                 # Configuração Vite com caminhos relativos
```

## Novidades da v2.12.0

- **Orçamento da Viagem (`BudgetStudio.jsx`):** Novo separador dedicado ao planeamento financeiro da expedição com cálculo automático de combustível por etapa (usando a distância da rota, consumo médio e margem extra), importação automática dos custos dos hotéis registados, geração rápida de alimentação diária, divisão entre custos por mota, por pessoa ou partilhados pelo grupo, e cálculo em simultâneo para condutor solo, casal (com pendura) e total global.

## Novidades da v2.11.0

- **Roadbook Integral em PDF dentro da Viagem:** Cartão dedicado no topo do separador **Cofre & Alojamentos** (e atalho direto **`📘 Roadbook PDF`** no cabeçalho da viagem) para carregar, substituir e abrir a versão integral paginada do roteiro em PDF (`doc_type = 'roadbook_pdf'`), sincronizado automaticamente com o **MotoAtlas Tour**.
