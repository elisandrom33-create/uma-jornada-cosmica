# Guia de publicação de matérias

Este projeto usa páginas HTML estáticas. Não existe um CMS conectado ao site nesta fase. O arquivo `templates/artigo-base.html` é um ponto de partida visual e estrutural; nunca deve ser publicado com os campos `{{...}}` ainda presentes.

## Fluxo

1. **Escolher a pauta:** definir a pergunta que a matéria responderá e por que ela importa.
2. **Apurar:** priorizar artigos científicos, dados originais, universidades, agências científicas e instituições públicas. Usar fontes secundárias para contexto, não como única sustentação de afirmações importantes.
3. **Verificar:** conferir datas, unidades, autoria, metodologia, limitações e se o resultado é preliminar ou consolidado.
4. **Escrever:** explicar o contexto antes do detalhe técnico; definir termos; separar observação, interpretação, hipótese e especulação.
5. **Referenciar:** cada afirmação factual relevante deve ser rastreável. Guardar URL, título, instituição e data de consulta.
6. **Montar a página:** copiar o modelo, substituir todos os marcadores, conferir título, resumo, categoria, data, tempo de leitura, imagem e fontes.
7. **Atualizar o catálogo:** adicionar o registro em `data/articles.json`, com `status: "published"`, caminho correto e metadados.
8. **Revisar e testar:** validar links, acentos, mobile, metadados, carregamento e ausência de marcadores do modelo.
9. **Publicar:** abrir PR, validar a prévia Vercel e só então integrar à `main`.

## Regras editoriais

- Não inventar fontes, números, citações, imagens ou links.
- Não transformar hipótese em fato estabelecido.
- Informar quando uma pesquisa é preliminar, pequena, observacional ou ainda não revisada por pares.
- Não usar manchetes que prometam mais do que o estudo demonstra.
- Em assuntos que mudam, indicar a data de atualização.
- Identificar publicidade, patrocínio e conteúdo de parceiros de forma explícita.
- Corrigir erros materiais e atualizar a matéria com transparência.

## Registro no catálogo

Cada matéria publicada deve ter pelo menos:

- `title`: título final.
- `slug`: identificador sem acentos.
- `path`: caminho público do HTML.
- `category`: categoria principal.
- `summary`: resumo fiel ao conteúdo.
- `published_at`: data ISO (AAAA-MM-DD).
- `reading_minutes`: estimativa razoável.
- `status`: `draft` ou `published`.
- `sources`: fontes com nome e URL.

O corpo completo fica na página HTML; o catálogo guarda os metadados usados pelo arquivo de descobertas e por futuras edições da newsletter.

## Newsletter

A newsletter pode reaproveitar título, resumo, categoria e link de matérias publicadas. O catálogo não envia e-mails sozinho: programação, consentimento, segmentação, descadastro e automações continuam sob responsabilidade da conta Klaviyo. Nunca enviar uma matéria em rascunho.
