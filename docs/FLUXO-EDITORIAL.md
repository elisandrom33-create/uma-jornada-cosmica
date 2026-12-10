# Sistema editorial — Uma Jornada Cósmica

## Estrutura atual
O site é estático (HTML/CSS/JavaScript). O catálogo de matérias fica em `data/articles.json`; cada artigo publicado continua sendo uma página HTML independente em `/descobertas/`. A página `/descobertas.html` lista os artigos publicados.

## Fluxo de publicação
1. Pesquisar a pauta em fontes primárias ou instituições reconhecidas.
2. Registrar a fonte, data de consulta e data da publicação.
3. Redigir com linguagem séria, acessível e sem sensacionalismo.
4. Separar claramente observação, interpretação, hipótese e incerteza.
5. Criar a página HTML usando o padrão visual das matérias existentes.
6. Adicionar os metadados ao catálogo JSON.
7. Conferir links, responsividade, título, descrição e fontes.
8. Abrir PR e validar a prévia antes de integrar à produção.

## Campos obrigatórios por artigo
- `title`: título editorial.
- `slug`: identificador simples, sem acentos.
- `path`: caminho público da matéria.
- `category`: categoria principal.
- `summary`: resumo factual.
- `published_at`: data ISO (AAAA-MM-DD).
- `reading_minutes`: estimativa de leitura.
- `status`: `draft` ou `published`.
- `sources`: lista de nome e URL de fontes.

## Regras editoriais
- Não publicar números ou descobertas sem fonte rastreável.
- Não usar texto demonstrativo como se fosse notícia.
- Identificar conteúdo patrocinado.
- Corrigir publicamente erros materiais e atualizar a data de revisão.
- Para assuntos em evolução, informar a data de atualização e evitar apresentar resultados preliminares como consenso.

## Reutilização na newsletter
O catálogo fornece título, resumo, categoria e caminho da matéria para compor futuras edições. O envio automático não é executado pelo site estático: a programação, segmentação e consentimento devem ser configurados no Klaviyo. A newsletter deve selecionar somente matérias publicadas e verificadas.


## Atualização automática de Em Pauta

O workflow `.github/workflows/atualizar-em-pauta.yml` executa a coleta RSS diariamente às 08:10 (horário de Brasília). Ele atualiza somente `data/em-pauta.json`, que alimenta a seção Em Pauta do portal. Se não houver pauta nova, mantém o arquivo anterior. Se todos os feeds falharem, a execução termina com erro e não substitui o conteúdo existente.

Essa rotina não publica reportagens completas nem altera o catálogo `data/articles.json`. Matérias autorais continuam exigindo apuração, fontes, revisão editorial, validação e publicação separada.

### Limite importante da tradução e da validação automática

Os títulos e resumos em português do coletor são produzidos por um glossário EN->PT. Trata-se de tradução parcial, não de revisão linguística ou editorial. Os campos `title_en` e `summary_en` preservam os textos originais. O workflow confere sintaxe, estrutura do JSON, campos obrigatórios, URLs HTTPS e datas; ele **não** confirma a fidelidade da tradução, a precisão científica da notícia nem realiza revisão por IA ou por uma pessoa. Essa etapa ainda precisa ser implementada antes de chamar o fluxo de redação automática completa.


### Tradução e seleção de notícias

O coletor usa o modelo aberto Argos Translate EN->PT-BR, executado localmente no runner do GitHub Actions. O modelo é armazenado em cache para evitar novo download quando o cache está disponível. Isso faz tradução automática, não revisão editorial humana nem validação científica. O coletor descarta itens de entretenimento e resumos que pareçam menus ou texto de navegação; quando o RSS não fornece um resumo útil, tenta extrair a descrição da página original. Imagens RSS são verificadas e, se falharem, o coletor tenta a imagem Open Graph da matéria.
