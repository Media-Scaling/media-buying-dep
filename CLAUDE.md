# Media Buying Hub

Plataforma interna do setor Media Buying da Media Scaling: clientes de ads, peças, pipeline, resultados e relatórios. Dono: Jesiel Marins.

- Stack, branches, commits e checagens antes do push: `CONTRIBUTING.md`.
- Modelo de dados e regras de negócio (views, estágios, "needs attention"): `docs/DATA_MODEL.md`. Regra de negócio fica no banco, não na tela.
- Produção: https://media-buying-dep-media-scaling.vercel.app (Vercel, deploy a cada push na `main`). Supabase `xbixyeviiivzfbtbswsk`.
- Login: Google, só contas @mediascaling.com; quem entra pela primeira vez é `viewer` (só leitura).
- Interface em inglês (a liderança é americana). Sem itálico em textos.
- Trabalhar **uma fase por vez**. Commit, push, deploy e mudança destrutiva no banco só com o OK do Jesiel.

## Backlog de features e correções

Fonte única do que falta fazer no Hub. Todo agente que trabalhar aqui lê esta seção antes de começar e a atualiza ao terminar: muda o status, põe a data e o commit. Item novo entra com o próximo número da sua lista (F para feature, C para correção), sem renumerar os outros.

Status: `Ideia` (registrado, sem definição) · `A definir` (precisa de decisão do Jesiel antes de codar) · `Planejado` (definido, pronto para pegar) · `Em andamento` · `Feito` (data + commit).

### Correções

| # | Item | Status | Notas |
|---|---|---|---|
| C1 | Revisão de design e de todas as telas (fase 4) | Planejado | Referência visual em `C:\Projetos\Media Scaling\contexto\design-media-buying-hub.md`. Pode absorver C2. |
| C2 | Clicar no nome do cliente na lista Clients joga a tela para cima | Planejado | Bug de scroll ao abrir o cliente. |
| C3 | Next step vira opção fixa por etapa; o campo Missing from client deixa de existir | A definir | O Jesiel define as opções de cada etapa. Colunas atuais: `clients.next_step` e `clients.missing_from_client`. A remoção precisa de migration e de revisar a view `client_overview`. |
| C4 | Close Model com menu de opções (como Niche) | A definir | Definir os tipos de fechamento. |
| C5 | CRM com menu de opções (como Niche) | A definir | Definir a lista de CRMs. |
| C6 | Estágios das peças com menu de opções (como Niche), e esses estágios definem as fases do processo | A definir | Pode levar a uma revisão completa do processo (7 etapas, regras da `client_overview`). Fazer depois de C3. |

### Features

| # | Item | Status | Notas |
|---|---|---|---|
| F1 | Conexão automática com o Meta (dados de campanhas ao vivo) | Ideia | Depende do BM novo do Meta e de as contas dos clientes estarem nele. Base para F2 e F3. |
| F2 | CPs consultam os dados do funil (GHL + Meta) em tempo real | Ideia | O Jesiel prometeu à liderança abrir o Hub à empresa toda, principalmente aos CPs. Depende de F1 e de uma integração com o GHL. |
| F3 | Forecasting de resultados + cálculo de premissas | Ideia | Previsão do funil a partir da verba e das taxas (CPL, comparecimento, fechamento). |
| F4 | Hierarquia de usuários | A definir | Papéis atuais: admin, manager, account_manager, tech, viewer. Definir quem vê e edita o quê. |
| F5 | Reorganizar a barra lateral (seções da plataforma) | A definir | Menus aprovados em 23/11: Overview, Pipeline, My queue, Clients, Assets, Ad ideas, Reports, Settings. |
| F6 | Seção com o fluxo do setor (estilo mindmap) para os CPs entenderem como funciona a mídia paga | Ideia | |
| F7 | Página Academy para os CPs estudarem e tirarem dúvidas de Paid Ads | Ideia | Pode conter F6. |
| F8 | Usuário altera os dados do próprio perfil | Planejado | |
| F9 | Desativar usuário e transferir os clientes dele | Planejado | Desativar e reativar já existem na tela Team, mas precisam da `SUPABASE_SERVICE_ROLE_KEY` na Vercel. Falta transferir os clientes. |
| F10 | Desenhar o processo de offboarding de clientes | A definir | O Logan pediu (24/11) junto com a publicação dos funis em subcontas do GHL da MS. Primeiro processo, depois tela. |
