# VRUMBORA: documento de apresentação institucional

> Plataforma de transporte por aplicação, pensada para ser **acessível, segura, transparente**
> e pronta a crescer para outras cidades e países.

---

## 1. Em resumo

O VRUMBORA liga passageiros a motoristas verificados, numa só aplicação para telemóvel, com
um painel web para a equipa de operações. Tem três diferenças principais:

1. **Preço justo e negociável dentro de limites.** O passageiro vê um preço sugerido, calculado
   a partir de regras públicas e versionadas. Pode propor outro valor, e o motorista pode
   contrapropor, mas **sempre dentro de um intervalo mínimo e máximo** definido pela operadora.
   Assim não há leilões abusivos nem preços escondidos.
2. **Motoristas de confiança.** O passageiro pode marcar motoristas favoritos e
   pedir-lhes viagens primeiro. Também pode definir um **círculo de confiança** (familiares ou
   amigos) que acompanha a viagem em tempo real.
3. **Troco digital instantâneo.** Quando o passageiro paga em dinheiro e o motorista não tem
   troco, o troco pode ficar guardado como **crédito** para a próxima viagem. Cada valor fica
   registado em contabilidade de dupla entrada, sem que o dinheiro "desapareça".

![Visão geral do painel](imagens/01-visao-geral.png)

---

## 2. Benefícios para a cidade e para as pessoas

| Para quem | Benefício |
|---|---|
| **Passageiros** | Preço conhecido antes de entrar no carro, motorista identificado (nome, foto, matrícula), código PIN para iniciar a viagem, botão SOS, partilha da viagem com a família, avaliações. |
| **Motoristas** | Verificação de documentos transparente, comissão clara, saldo visível na app, possibilidade de negociar dentro de regras justas, clientes fiéis através dos favoritos. |
| **Autoridades** | Motoristas e veículos verificados com documentos válidos, registo completo e inalterável de cada viagem e de cada ação da equipa, relatórios por dia, exportação CSV. |
| **Economia local** | Emprego para motoristas e motociclistas (categorias Económico, Conforto e Moto), pagamento em dinheiro aceite, sem obrigar a ter cartão bancário. |

---

## 3. Segurança

- **Verificação de motoristas (KYC):** documento de identidade, carta de condução, registo e
  seguro do veículo. Cada documento é revisto pela equipa e tem data de validade. Quando um
  documento expira, o motorista deixa de poder receber viagens até o renovar.
- **Idade máxima do veículo por categoria**, definida pela operadora e não fixa no código.
- **PIN da viagem:** a viagem só começa quando o motorista introduz o código que o passageiro
  lhe diz. Assim confirma-se que é a pessoa certa e o carro certo.
- **Botão SOS** (passageiro e motorista): mantido 2 segundos, cria um alerta crítico no painel
  de segurança e envia SMS ao círculo de confiança com uma **ligação da viagem em direto**.
  Depois continua a enviar a posição a cada 15 segundos.
- **Painel de segurança** para a equipa: alertas abertos em vermelho, posição no mapa,
  cronologia, ações de confirmar, escalar e resolver, todas registadas.
- **Avaliações** dos dois lados, e **denúncias** de incidentes não urgentes.

![Painel de segurança](imagens/05-seguranca.png)

---

## 4. Transparência e controlo

- **Regras de preço versionadas:** cada viagem guarda a versão da tabela de preços que usou.
  Uma alteração de preço nunca muda viagens antigas.

  ![Regras de preço](imagens/04-precos.png)

- **Detalhe de cada viagem:** cronologia, negociação, motoristas contactados e preço final.

  ![Detalhe de uma viagem](imagens/13-viagem-detalhe.png)

- **Registo de auditoria:** cada ação da equipa (aprovar um motorista, mudar um preço, ver
  dados pessoais, resolver um SOS) fica registada com quem, quando e o quê. O registo não pode
  ser apagado nem alterado.

  ![Registo de auditoria](imagens/11-auditoria.png)

- **Relatórios** por período e cidade: viagens pedidas e concluídas, taxa de conclusão,
  distância média, avaliações, receita. Também podem ser exportados em CSV. Os dias seguem a
  hora local da cidade.

  ![Relatórios](imagens/02-relatorios.png)

---

## 5. Dinheiro e contabilidade

- **Contabilidade de dupla entrada:** cada valor (comissão, troco, crédito, desconto) é
  registado em duas contas ao mesmo tempo. A soma de todos os saldos tem de dar **zero**. O
  painel verifica isto automaticamente e mostra "As contas batem certo".
- Os lançamentos **não podem ser apagados nem alterados**. Uma correção é sempre um novo
  lançamento visível.
- **Créditos e troco digital** ficam **desligados por país** até haver aprovação jurídica para
  guardar valor em nome dos clientes.
- **Promoções** com limites: data, número de utilizações, desconto máximo, primeira viagem. O
  custo do desconto fica registado e o motorista não perde dinheiro.

![Finanças: reconciliação](imagens/06-financas.png)

---

## 6. Proteção de dados pessoais

- O utilizador pode **descarregar os seus dados** e **apagar a conta** a partir da app.
- Ao apagar, os dados pessoais são anonimizados. Os registos financeiros e de segurança
  obrigatórios ficam guardados sem identificar a pessoa. Se ainda houver créditos, a app avisa e
  pede confirmação.
- A equipa só vê os dados de que precisa para a sua função: Operações, Suporte, Finanças,
  Análise e Verificação têm permissões diferentes, limitadas ao país onde trabalham.
- Entrada da equipa com palavra-passe **e** código de autenticação (dois fatores).
- Ligações seguras (HTTPS) e segredos guardados num cofre de segredos da cloud, nunca no código.

---

## 7. Preparado para crescer

- **Vários países e cidades:** moeda, comissão, impostos, preços, categorias e regras de
  créditos são **dados configuráveis** por país e cidade, e não regras fixas no código.
- **Idiomas:** português e inglês, com mais idiomas fáceis de acrescentar.
- **Arquitetura modular:** o sistema está dividido em módulos independentes (contas, motoristas,
  viagens, preços, pagamentos, segurança, suporte, relatórios). Cada módulo pode crescer à parte.

---

## 8. Estado atual (com honestidade)

| Pronto | Ainda por fazer antes do lançamento público |
|---|---|
| App de passageiro e motorista (Android e iPhone) | Contrato com fornecedor de SMS (os códigos de entrada) |
| Painel de operações completo | Alojamento na cloud com cópias de segurança |
| Preços, negociação, despacho, segurança, suporte, promoções, relatórios | Chave do Google Maps (mapas e rotas reais) |
| Contabilidade e reconciliação | Pagamentos eletrónicos (multicaixa / carteiras móveis): **ainda não integrados** |
| Testes automáticos (mais de 100 cenários) | Licenças, termos de utilização, política de privacidade revista por advogado |
| | Publicação nas lojas Google Play e App Store |

> **Na demonstração, os dados são fictícios.** Os nomes, telefones, viagens e valores foram gerados
> para mostrar o sistema a funcionar. Os pagamentos são apenas em **dinheiro** ou **créditos**;
> não há pagamentos por cartão nem por carteira móvel nesta versão.

---

## 9. O que pedimos às instituições

1. Esclarecimento do enquadramento legal para transporte por aplicação (licença da
   operadora, requisitos para motoristas e veículos).
2. Parecer sobre o **troco digital / créditos** (guardar pequenos valores em nome do cliente).
3. Canal de contacto com as forças de segurança para os alertas SOS.
4. Requisitos de partilha de dados (relatórios, auditoria) e de proteção de dados pessoais.
