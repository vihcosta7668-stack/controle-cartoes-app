# Controle de Cartões

App web (PWA) para acompanhar faturas do Nubank, do Itaú e do Mercado Pago, quem me deve, compras em grupo, o que já está comprometido nos próximos meses, a obra da casa e as viagens do casal. Funciona no navegador do notebook e do celular (pode ser instalado na tela inicial).

Este repositório é **público e só contém código**. Os dados ficam numa **Planilha Google** sua, gravada por um Apps Script (`apps-script/Code.gs`). Planilha do Google não pausa nem é apagada por falta de uso.

## Onde ficam os dados

| Aba da planilha | O que é |
|---|---|
| `_dados` | tudo dos cartões (faturas, lançamentos, divisões, pessoas, regras, grupos, cobranças, renda) em JSON, dividido em pedaços. É a fonte do app: não edite. |
| `_casa` | casa e viagens, no mesmo formato. Só existe depois de criar o espaço no app. |
| `Lançamentos`, `Me devem`, `Cobranças`, `Pessoas` | só para você olhar e filtrar. O script reescreve essas abas a cada gravação; mexer nelas não muda o app. |

Gravações usam um número de revisão: se outro aparelho salvou antes, o script recusa e o app pergunta qual versão manter, sem sobrescrever às cegas.

## Configurar a planilha (uma vez)

1. No Google Drive, crie uma planilha em branco (por exemplo "Controle de Cartões - dados").
2. *Extensões → Apps Script*. Apague o conteúdo de `Código.gs`, cole o `apps-script/Code.gs` deste repositório e salve.
3. *Implantar → Nova implantação → engrenagem → App da Web*. Executar como: **Eu**. Quem pode acessar: **Qualquer pessoa**. Implantar e autorizar com a sua conta (aviso "app não verificado": Avançado → Acessar).
4. Copie o endereço do App da Web (termina em `/exec`).
5. Volte à planilha e recarregue a página. No menu **Controle de Cartões → Mostrar a chave de acesso**, copie a chave.
6. Abra o app, cole o endereço e a chave e escolha um PIN. Para a tela de entrada pedir só a chave e o PIN, coloque o endereço em `js/config.js`.

"Qualquer pessoa" vale só para o endereço responder; sem a chave, o script não devolve nada, e quem abre o endereço no navegador vê só uma mensagem. Se a chave vazar, use *Gerar uma chave nova* no mesmo menu e entre de novo nos aparelhos. Depois de mudar o `Code.gs`: *Implantar → Gerenciar implantações → lápis → Versão: Nova versão → Implantar* (o endereço continua o mesmo).

### Trazer os dados da versão anterior

No primeiro acesso, o app oferece *Importar dados.json*. Use o arquivo de *Baixar cópia (.json)* (Ajustes → Dados e segurança). Para casa e viagens, em *Ajustes → Casa e viagens → Criar o espaço*, escolha o `compartilhado.json`.

## Publicar

1. Suba o conteúdo desta pasta neste repositório (branch `main`).
2. *Settings → Pages → Build and deployment → Deploy from a branch → `main` / `(root)`*.
3. O endereço fica `https://SEU-USUARIO.github.io/controle-cartoes/`.

## Segurança

- Nenhum dado financeiro, nome ou chave Pix está neste repositório.
- RLS em todas as tabelas: dados pessoais só com `dono = auth.uid()`; casa e viagens só para quem está em `espaco_usuarios`. A chave anon sozinha não lê nada.
- A chave de acesso da planilha fica no aparelho cifrada com AES-GCM; a chave de cifra vem do seu PIN (PBKDF2, 310 mil iterações). Sem o PIN, o que está salvo no navegador não abre.
- O app trava depois de 10 minutos em segundo plano, a não ser que o aparelho esteja marcado como *Manter conectado* (opção na tela do PIN e em Ajustes). Nesse caso a chave derivada do PIN fica no IndexedDB do navegador como chave não exportável: a sessão continua cifrada, mas quem abrir o app nesse aparelho entra sem PIN. *Bloquear agora* desliga a opção e volta a pedir o PIN.
- CSV e PDF são lidos no próprio aparelho (pdf.js incluído em `vendor/`, sem CDN). Da fatura do Itaú só são extraídos os lançamentos; CPF, endereço e código de barras são ignorados.
- Política de segurança (CSP) só permite conexão com `script.google.com` e `script.googleusercontent.com`; nenhum script de terceiros.
- Se perder o aparelho: em *Authentication → Users*, troque a senha do usuário ou use *Sign out user* para derrubar as sessões.

## Casa e viagens (uma vez)

1. Quem usar casa e viagens precisa da chave de acesso, e com ela enxerga também as faturas (a planilha não separa os dois).
2. Um de vocês: *Ajustes → Casa e viagens* → seu nome → *Criar o espaço* (opcionalmente importando o `compartilhado.json`). O app mostra um código de 8 caracteres.
3. O outro: entra no app com a própria conta → *Ajustes → Casa e viagens* → seu nome → *Entrar com código*.

Use sempre o mesmo nome; é por ele que o app sabe quem você é. Quando os dois editam ao mesmo tempo, o app baixa a versão do outro, reaplica a sua alteração e salva de novo.

## Lembrete diário de cobranças

O script `scripts/cobrancas.mjs` do repositório de dados ainda lê do Supabase e **não funciona com a planilha** até ser adaptado (a planilha pode devolver os dados a ele, ou o próprio Apps Script pode mandar o lembrete por e-mail). Até lá, o lembrete diário fica parado.

## Como funciona "cabe no bolso"

Para cada mês: renda − contas fixas fora do cartão − o que você separa para a casa − sua parte das faturas (parcelas e fixos já conhecidos; no mês atual, também a fatura que já fechou) − sua parte dos gastos de viagem ainda não comprados. Gasto no seu cartão cai no mês do vencimento pelo ciclo do cartão; no cartão do outro, a sua parte começa no mês seguinte à compra; Pix/débito no mês da compra. Abaixo da margem fica amarelo; negativo, vermelho. Renda e faturas não saem das suas tabelas.

Ao marcar um gasto de viagem como comprado no cartão, o app lança a 1ª parcela na sua fatura (com a parte do outro em "Me devem"). Quando a fatura do banco for importada, esse lançamento é trocado pelo do banco se o valor bater e a data tiver até 3 dias de diferença; se não bater, a importação avisa e você apaga o duplicado.

## Salário x faturas

Em *Ajustes → Renda e compromissos* ficam os dois pagamentos do mês (adiantamento e salário): o valor que cai na conta, já sem os descontos do holerite, e o dia (dia do mês ou N-ésimo dia útil; dia fixo no fim de semana conta na sexta anterior, feriados não). No Resumo, cada pagamento aparece com as faturas que vencem até o pagamento seguinte, a sua parte de cada uma, as contas fixas e a casa (no pagamento escolhido) e quanto sobra. Se ainda te devem nessas faturas, mostra quanto você precisa adiantar caso não paguem antes do vencimento. Com os dois pagamentos preenchidos, a renda do mês passa a ser a soma deles (também na checagem "cabe no bolso").

## Como o planejamento calcula

Tela **Planejamento** (no celular, em *Mais* ou pelo atalho *Planejar* no Início). Você informa o saldo da conta, o limite por dia, a reserva e os cartões do dia a dia; cartões, faturas, parcelas, assinaturas, divisões e salários vêm do app.

- Compra no cartão não mexe no saldo no dia: ele só muda quando a fatura é paga.
- De hoje em diante, cada dia soma o limite diário na fatura do cartão indicado (o que faz a compra vencer mais longe, pelo fechamento e vencimento de *Ajustes*). O que já foi lançado vem da própria fatura.
- Entra só a sua parte de cada fatura. O que os outros devem aparece como aviso.
- O que entra ou vence no mesmo dia em que o saldo foi conferido conta como já incluído nele.
- *Posso comprar?* responde **Pode comprar** (mantém a reserva), **Cabe, mas usa a reserva** (fica positivo) ou **Não cabe** (fica negativo), olhando os dias em que a compra muda o saldo, até 24 meses.
- A projeção vai até o fim do 4º mês seguinte. O que você configura é salvo junto dos dados do app (sem aba própria na planilha).

Testes (dados inventados): `node --test tests/planejamento.test.mjs`. Se o Node reclamar de `import` em `js/`, rode numa cópia com um `package.json` contendo `{"type":"module"}`.

## Como as faturas entram

- **Nubank**: exporte a fatura em CSV (`Nubank_AAAA-MM-DD.csv`; a data do nome é o vencimento) e importe. Pode reimportar quantas vezes quiser no mês: o que você marcou é mantido.
- **Pagamentos no CSV do Nubank**: pagamento feito até o vencimento da fatura anterior conta para a anterior; depois disso, é antecipação da atual. Na importação dá para trocar e informar o valor que aparece no app do banco — o app mostra a diferença e, se existir, a combinação de pagamentos que fecha o valor.
- **Itaú**: importe o PDF da fatura fechada. O app confere a soma com o total do PDF e cria as parcelas da próxima fatura como "previstas". Compras do dia a dia você lança à mão; quando o PDF seguinte chegar, as lançadas à mão que baterem (mesmo valor, até 3 dias de diferença) são substituídas pelas do PDF mantendo a divisão.
- **Itaú, fatura aberta (planilha)**: no site do Itaú, baixe a fatura aberta em Excel (.xlsx) e escolha o arquivo em *Importar*. O app confere a soma das compras com o "Valor (parcial)" da planilha, usa o vencimento dela, deixa desmarcado o que já está na mesma fatura ou já é previsto (parcelas pelo número; fixos pelo valor, aceitando até 15% de diferença de câmbio quando a descrição tem palavra em comum) e ignora os pagamentos. Os lançamentos entram como "lançado à mão" e são trocados pelos do PDF quando a fatura fechar. Pode importar de novo depois: o que já entrou não repete.
- **Mercado Pago**: importe o PDF da fatura. O app confere a soma com consumos + encargos do resumo. Pagamentos da fatura anterior entram como pagamento; o número do cartão e o nome do titular são ignorados. O PDF do Mercado Pago não lista as parcelas da próxima fatura uma a uma; elas são projetadas a partir de "Parcela n de m".
- **Fatura ainda aberta (antes de o banco liberar o PDF/CSV)**: em Faturas → *Colar lançamentos*, cole o texto copiado da tela de lançamentos do banco ou digite uma compra por linha (`05/11 Uber 23,90`). O app mostra o que leu antes de lançar, deixa desmarcado o que já está no app (mesmo valor, até 3 dias) e as parcelas que já são previstas, e ignora pagamentos. Os colados entram como "lançado à mão", com as regras automáticas, e são trocados pelos do banco quando a fatura fechada for importada.
- Parcela seguinte de uma compra herda automaticamente a pessoa/divisão da anterior. Regras (Ajustes) cobrem compras recorrentes.

## Arquivos

| Arquivo | Função |
|---|---|
| `js/parsers.js` | leitura do CSV Nubank e dos PDFs Itaú e Mercado Pago |
| `js/planos.js` | casa, viagens e a checagem "cabe no bolso" |
| `js/importer.js` | junta a fatura importada com os dados existentes |
| `js/calc.js` | faturas, previsões, quem me deve, grupos, cobranças |
| `js/planejamento.js` | planejamento: limite por dia, cartão do dia, saldo projetado e teste de compra |
| `js/pix.js` | Pix copia e cola (BR Code) com valor |
| `js/config.js` | endereço do App da Web do Apps Script (opcional) |
| `js/store.js` | chamadas ao Apps Script e cifra da chave de acesso pelo PIN |
| `apps-script/Code.gs` | script da planilha: `carregar_*`/`salvar_*`, conflito por revisão e abas de visualização |
| `supabase/schema.sql` | legado, da versão com Supabase; não é mais usado |
| `js/app.js`, `js/ui.js`, `css/app.css` | interface |

Ao alterar `calc.js`, `util.js` ou `pix.js`, copie também para `scripts/lib/` do repositório de dados (o lembrete diário usa os mesmos cálculos).
