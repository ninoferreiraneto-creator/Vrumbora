# Roteiro da demonstração (cerca de 20 minutos)

Guia passo a passo para quem apresenta. Antes de começar, prepare o ambiente com
[PREPARAR-DEMONSTRACAO.md](PREPARAR-DEMONSTRACAO.md).

**Material:** um portátil ligado a um projetor com o painel aberto, e **dois telemóveis**:
um com a conta da **passageira Ana Paula** e outro com a do **motorista João Manuel**.
Os telefones e as palavras-passe estão na folha de acessos privada (`demo-access.local.md`),
que nunca vai para o GitHub.

> Comece sempre por dizer: *"Os dados que vão ver são fictícios, criados para a demonstração."*

---

## Parte 1: o painel da operadora (7 minutos)

1. **Visão geral.** Mostre os números de hoje e dos últimos 7 dias, e a lista "À espera da
   equipa" (alertas de segurança, pedidos de suporte, motoristas por verificar).

   ![Visão geral](imagens/01-visao-geral.png)

2. **Relatórios.** Escolha os últimos 30 dias. Mostre a taxa de conclusão, a distância média, a
   avaliação média e o gráfico diário. Explique que os dias seguem a hora de Luanda e que pode
   **descarregar o CSV** para as autoridades.

   ![Relatórios](imagens/02-relatorios.png)

3. **Corridas → abrir uma viagem.** Mostre a cronologia, a negociação e os motoristas
   contactados. A mensagem a passar: *"cada viagem fica registada do início ao fim"*.

   ![Lista de viagens](imagens/03-viagens.png)
   ![Detalhe de uma viagem](imagens/13-viagem-detalhe.png)

4. **Regras de preço.** Mostre que o preço depende de regras públicas (preço base, por km, por
   minuto, mínimo, intervalo de negociação) e que cada versão fica guardada.

   ![Regras de preço](imagens/04-precos.png)

---

## Parte 2: uma viagem ao vivo (8 minutos)

1. **Entrar na app** (telemóvel da passageira): introduza o telefone da Ana Paula e peça o
   código. No painel, abra **Códigos de demonstração**: o código aparece em poucos segundos.
   Explique: *"em produção, este código chega por SMS; na demonstração aparece aqui"*.

   ![Códigos de demonstração](imagens/12-codigos-demo.png)

2. **Motorista online** (segundo telemóvel): entre como João Manuel e ponha-se **disponível**.
3. **Pedir a viagem:** escolha o destino. Mostre o **preço sugerido** e o intervalo permitido.
   Use o código promocional **`BEMVINDO`** ou **`LUANDA10`**.
4. **Negociar:** a passageira propõe um valor um pouco mais baixo. O motorista pode aceitar ou
   contrapropor, mas sempre dentro do intervalo.
5. **PIN:** quando o motorista chega, a passageira diz o PIN e o motorista introduz-o. Só depois
   a viagem começa.
6. **Partilhar a viagem:** mostre a ligação de acompanhamento em direto (abre no navegador sem
   app).
7. **Terminar e pagar em dinheiro:** se o motorista não tiver troco, mostre o **troco digital**:
   o valor passa para créditos da passageira, visíveis na carteira.
8. **Avaliar** dos dois lados e marcar o motorista como **favorito**.

> Se a rede falhar, mostre os ecrãs equivalentes já registados no painel. Os dados de 30 dias
> já lá estão.

---

## Parte 3: segurança, apoio e contas (5 minutos)

1. **SOS:** no telemóvel da passageira, mantenha o botão SOS 2 segundos. No painel, em
   **Segurança**, o alerta aparece a vermelho. Confirme ("ajuda a caminho"), acrescente uma nota
   e resolva.

   ![Segurança](imagens/05-seguranca.png)

2. **Suporte:** mostre um pedido de ajuda e a resposta da equipa.

   ![Suporte](imagens/09-suporte.png)

3. **Finanças:** mostre "As contas batem certo", os saldos dos motoristas (comissões em dívida)
   e o troco em créditos. Sublinhe: *"nenhum valor pode ser apagado; as correções ficam
   visíveis"*.

   ![Finanças](imagens/06-financas.png)
   ![Saldos dos motoristas](imagens/07-motoristas-saldos.png)
   ![Troco em créditos](imagens/08-trocos.png)

4. **Promoções:** limites de uso, datas e desconto máximo.

   ![Promoções](imagens/10-promocoes.png)

5. **Auditoria:** termine aqui. Mostre que as ações da demonstração (o SOS que acabou de
   resolver, os códigos vistos) já estão no registo.

   ![Auditoria](imagens/11-auditoria.png)

---

## Perguntas frequentes

| Pergunta | Resposta curta |
|---|---|
| *Aceita cartão / carteira móvel?* | Ainda não. Nesta versão: dinheiro e créditos. A integração com pagamentos eletrónicos é um passo seguinte, depois de escolher o parceiro. |
| *Quem define os preços?* | A operadora, por cidade e categoria, com regras públicas e versionadas. A negociação fica sempre dentro de limites. |
| *E se um motorista tiver documentos caducados?* | Deixa de receber viagens automaticamente até os renovar. |
| *Onde ficam os dados?* | Numa cloud com cópias de segurança e encriptação. O país e o fornecedor podem ser escolhidos conforme a lei. |
| *Funciona noutras cidades?* | Sim. Países, cidades, moedas e preços são dados configuráveis: não é preciso alterar o código nem publicar uma nova versão. |
| *Os créditos são legais?* | Por isso estão desligados por país até haver parecer jurídico. Na demonstração estão ligados apenas para mostrar. |
