# Guia de lançamento: colocar o VRUMBORA online

Este guia é para quem não programa. Explica **o que fazer, por que ordem e quem faz** cada passo.
Onde aparece 🧑‍💻, o passo precisa de um programador (pode pedir ao Claude ou a um técnico). Onde
aparece ⚖️, precisa de um advogado ou contabilista.

> **Regra de ouro dos segredos:** palavras-passe, chaves e tokens **nunca** se enviam por email ou
> chat, **nunca** vão para o GitHub e **nunca** ficam num documento partilhado. Ficam apenas no
> **cofre de segredos** da cloud (por exemplo, AWS Secrets Manager) e num gestor de palavras-passe
> pessoal (por exemplo, Bitwarden ou 1Password).

---

## Visão geral (por ordem)

| # | Passo | Quem | Tempo típico |
|---|---|---|---|
| 1 | Empresa, licenças e documentos legais | Você + ⚖️ | semanas a meses (começar já) |
| 2 | Contas de serviços (cloud, domínio, Google, Expo, lojas) | Você | 1 a 2 semanas (Apple/D-U-N-S demora) |
| 3 | Fornecedor de SMS | Você + 🧑‍💻 | 1 a 3 semanas |
| 4 | O que ainda falta programar | 🧑‍💻 | 1 a 2 semanas |
| 5 | Cloud: servidores, base de dados, segredos | 🧑‍💻 (com você presente) | 2 a 5 dias |
| 6 | Configurar o país, preços e equipa no painel | Você | 1 a 2 dias |
| 7 | App: builds de teste e piloto com motoristas reais | Você + 🧑‍💻 | 2 a 4 semanas |
| 8 | Publicar nas lojas | Você + 🧑‍💻 | 1 a 3 semanas (revisão das lojas) |
| 9 | Depois do lançamento: vigiar, cópias de segurança, apoio | Você + 🧑‍💻 | contínuo |

---

## Passo 1: empresa, licenças e documentos legais ⚖️

Comece já, porque é o passo mais lento.

1. **Empresa registada**, com conta bancária e número de contribuinte. As lojas de apps, a cloud e
   o fornecedor de SMS vão pedir estes dados.
2. **Licença de atividade** para transporte por aplicação junto da entidade reguladora dos
   transportes do país. Pergunte que requisitos exigem aos motoristas e aos veículos (idade
   máxima, seguro, inspeção). Depois configure-os no painel, porque **não estão fixos no código**.
3. **Proteção de dados pessoais:** pergunte ao advogado se é preciso notificar ou pedir autorização à
   autoridade de proteção de dados (em Angola, a Agência de Proteção de Dados) e **onde podem ficar
   os dados** (no país ou numa região da cloud no estrangeiro). A resposta decide a região da cloud
   no Passo 5.
4. **Documentos para os utilizadores:** Termos de Utilização, Política de Privacidade (precisa de
   um endereço público na internet, porque as lojas exigem) e contrato ou termos para motoristas
   (comissão, regras, desativação).
5. **Créditos / troco digital:** peça parecer sobre guardar valores em nome dos clientes (pode
   precisar de autorização do banco central). **Até ter parecer positivo, deixe os créditos
   desligados** no painel (Finanças → Definições por país). É assim que vêm por defeito.
6. **Impostos:** confirme com o contabilista a taxa de imposto sobre a comissão e configure-a no
   painel (Países e cidades).
7. **Seguros:** responsabilidade civil da plataforma, e confirme o seguro exigido aos veículos.

---

## Passo 2: criar as contas de serviços

Crie todas em nome da **empresa**, com um email da empresa e com **verificação em dois passos**
ligada.

| Conta | Para quê | Custo aproximado |
|---|---|---|
| **Domínio** (ex.: `vrumbora.ao` ou `.com`) | Endereços `https://` da API e do painel | ~10–60 USD/ano |
| **Cloud** (recomendado: **AWS**) | Servidores, base de dados, ficheiros, segredos | ~150–400 USD/mês no início |
| **Google Cloud** (só para o Maps) | Cálculo de rotas e distâncias reais | paga por uso, com crédito mensal gratuito |
| **Expo / EAS** (`expo.dev`) | Criar as apps e enviar notificações | gratuito para começar |
| **Google Play Console** | Publicar no Android | 25 USD, uma vez |
| **Apple Developer Program** (conta de organização) | Publicar no iPhone | 99 USD/ano. Precisa de número **D-U-N-S** da empresa (gratuito, demora 1 a 2 semanas) |
| **Gestor de palavras-passe** | Guardar os seus acessos | gratuito ou barato |

> Os preços são indicativos e mudam. Confirme sempre no site de cada serviço.

---

## Passo 3: fornecedor de SMS

O SMS é usado para os **códigos de entrada** e para os **alertas SOS** ao círculo de confiança.
Em produção, o sistema **recusa arrancar** sem um fornecedor de SMS real.

1. Peça propostas a 2 ou 3 fornecedores com boa entrega no país. Pode ser um fornecedor global
   (por exemplo, Twilio) ou um agregador local ligado aos operadores móveis. Pergunte:
   - entrega garantida para **todas** as operadoras do país;
   - preço por SMS;
   - registo do nome de remetente ("VRUMBORA");
   - se têm API HTTP com documentação.
2. Faça um teste com poucos números antes de assinar.
3. 🧑‍💻 Quando escolher, peça ao programador para ligar o fornecedor (ver Passo 4). A chave da API
   do fornecedor vai **direta para o cofre de segredos**. Não a envie por chat.

---

## Passo 4: o que ainda falta programar 🧑‍💻

Peça ao Claude ou a um programador. Os pontos 1 a 3 são obrigatórios: sem o primeiro, o sistema
**nem arranca em produção**; sem o segundo e o terceiro, as lojas recusam a app.

1. **Ligação ao fornecedor de SMS** escolhido, para os códigos de entrada e para os SMS do SOS.
   Hoje só existem a "consola" (para programadores) e a caixa de demonstração, e as duas são
   recusadas em produção.
2. **Conta para os revisores das lojas:** a Apple e a Google pedem uma forma de entrar na app
   para a revisarem. É preciso um mecanismo seguro (por exemplo, um número de teste com código fixo
   que só funciona para essa conta, fica no registo de auditoria e pode ser desligado no painel).
3. **Página web para pedir a eliminação da conta:** a Google Play exige uma ligação na internet,
   além do botão que já existe dentro da app.
4. **Páginas no painel para gerir a equipa** (criar, desativar, mudar papel) e para editar países,
   cidades, comissão, imposto, documentos exigidos e idade dos veículos. Até lá, o programador
   faz estas alterações diretamente na base de dados.
5. *(Opcional, mais tarde)* Mapa dentro da app (Google Maps SDK para Android e iOS).
6. *(Opcional, mais tarde)* Pagamentos eletrónicos: cartão, multicaixa ou carteiras móveis. Nesta
   versão, os pagamentos são em dinheiro e créditos.

---

## Passo 5: a cloud 🧑‍💻

Faça este passo com o programador, numa chamada de vídeo. Os acessos são **seus**: o programador
recebe um utilizador próprio com permissões limitadas, que pode ser desligado no fim.

### 5.1 Região

Escolha a região conforme o parecer do Passo 1. A mais próxima de Angola na AWS é
**`af-south-1` (Cidade do Cabo)**. É preciso ativá-la na conta, porque vem desligada por defeito.

### 5.2 O que criar (na AWS; outras clouds têm equivalentes)

| Peça | Serviço AWS | Notas |
|---|---|---|
| Base de dados | **RDS PostgreSQL** com a extensão **PostGIS** | Cópias automáticas diárias, recuperação a qualquer momento ("PITR") ligada, encriptação ligada, Multi-AZ quando houver tráfego |
| Cache e tempo real | **ElastiCache (Redis)** | Encriptação em trânsito |
| Documentos dos motoristas | **S3** (bucket privado) | `S3_SSE=aws:kms`, sem acesso público |
| API (servidor) | **ECS Fargate** com a imagem `infra/docker/api.Dockerfile` | Pelo menos 2 cópias. O balanceador (**ALB**) tem de aceitar WebSockets |
| Painel | **ECS Fargate** com `infra/docker/admin.Dockerfile` | Pode ficar só acessível à equipa (VPN ou lista de IPs), exceto a página pública `/trip/...` |
| Certificados `https` | **ACM** | Gratuitos |
| Segredos | **Secrets Manager** | Todas as chaves (ver 5.3) |
| Registos e alertas | **CloudWatch** | Alertas se a API falhar, se a base de dados encher ou se houver muitos erros |

Endereços sugeridos: `api.<domínio>` (API) e `painel.<domínio>` (painel e ligações de partilha de
viagem).

### 5.3 Configuração da API em produção

Gere **chaves novas** para produção com `node scripts/generate-dev-secrets.mjs`, num computador
seguro. Copie-as para o Secrets Manager e **apague o ficheiro** depois. Nunca reutilize as chaves
de teste ou de demonstração.

```bash
NODE_ENV=production
DATABASE_URL=…            # do RDS (no cofre)
REDIS_URL=rediss://…      # do ElastiCache (no cofre)
CORS_ORIGINS=https://painel.<domínio>
PUBLIC_WEB_URL=https://painel.<domínio>     # tem de ser https
JWT_PRIVATE_KEY_B64=… JWT_PUBLIC_KEY_B64=… OTP_HMAC_SECRET=… DATA_ENCRYPTION_KEY_B64=…   # no cofre
OTP_DEFAULT_PROVIDER=<fornecedor de SMS>    # Passo 4
SMS_PROVIDER=<fornecedor de SMS>
ROUTING_PROVIDER=google
GOOGLE_MAPS_API_KEY=…     # no cofre
PUSH_PROVIDER=expo
EXPO_ACCESS_TOKEN=…       # opcional, no cofre
S3_REGION=af-south-1  S3_BUCKET_KYC=…  S3_SSE=aws:kms
MIN_APP_VERSION=1.0.0
# NUNCA em produção: DEMO_MODE, OTP_DEFAULT_PROVIDER=console ou demo-inbox
```

Se alguma regra falhar (por exemplo, falta o SMS ou o `https`), a API **não arranca** e diz no
registo o que falta. É de propósito.

### 5.4 Chave do Google Maps

1. Na Google Cloud Console, crie um projeto, associe faturação e ative a **Routes API**.
2. Crie uma chave e **restrinja-a**: só à Routes API, e só aos endereços IP de saída da API (NAT da
   AWS).
3. Defina um **orçamento com alerta** (por exemplo, 50 USD/mês) para evitar surpresas.
4. Guarde a chave no Secrets Manager.

### 5.5 Arrancar

1. Corra as migrações da base de dados uma vez:
   `node dist/src/infrastructure/database/migrate.js` (tarefa única no ECS).
2. Arranque a API e o painel. Confirme que `https://api.<domínio>/health/live` responde.
3. Crie o **primeiro Super Admin** com `db:seed` (`ADMIN_SEED_EMAIL` e `ADMIN_SEED_PASSWORD` só para
   este comando). Guarde o código de autenticação na sua app de autenticação **na hora**, porque só
   aparece uma vez.
4. **Não** corra `demo:seed` em produção (o sistema também o recusa).

---

## Passo 6: configurar o país, os preços e a equipa

**No painel (você):**

1. **Regras de preço** reais por cidade e categoria (Económico, Conforto, Moto): preço base, por
   km, por minuto, mínimo e limites de negociação. Use o simulador antes de publicar.
2. **Finanças → Definições por país:** créditos **desligados** até haver parecer (Passo 1).
3. **Promoções**, se quiser campanhas de lançamento.

**Com o programador 🧑‍💻** (hoje o painel só mostra estes dados e ainda não os edita; ver Passo 4):

4. **País e cidades:** moeda, comissão, imposto e fuso horário de cada cidade.
5. **Verificação de motoristas:** documentos exigidos e idade máxima dos veículos por cidade e
   categoria.
6. **Equipa:** uma conta para cada pessoa, com o papel certo (Operações, Suporte, Finanças,
   Análise, Verificação) e só no país dela. Cada pessoa recebe uma palavra-passe temporária (por
   um canal seguro, nunca por email ou chat) e ativa o seu código de autenticação. Nunca partilhe
   contas.

Tudo isto são **dados**, não código: mudar uma comissão ou acrescentar uma cidade não obriga a
publicar uma nova versão.

---

## Passo 7: app, testes e piloto

1. 🧑‍💻 Em `apps/mobile`, corra `eas init`. Isto liga a app à sua conta Expo e dá o
   **ID do projeto**.
2. No site da Expo, em **Environment variables**, para os ambientes `preview` e `production`, defina:
   - `EXPO_PUBLIC_API_URL=https://api.<domínio>`
   - `EXPO_PUBLIC_EAS_PROJECT_ID=<ID do projeto>`

   Estes dois valores não são segredos.
3. **Notificações:**
   - Android: crie um projeto Firebase, gere a chave de serviço FCM V1 e carregue-a na Expo
     (Credentials).
   - iPhone: a Expo cria a chave APNs quando faz o primeiro build iOS com a sua conta Apple.
4. Build de teste: `eas build --profile preview --platform android` dá um APK para instalar
   diretamente nos telemóveis do piloto.
5. **Piloto fechado** com 10 a 20 motoristas reais e pessoas de confiança, numa só cidade, durante
   2 a 4 semanas. Teste em vários modelos de Android (a localização em segundo plano muda de marca
   para marca), em zonas com rede fraca e à noite. Teste também o **SOS** com o círculo de
   confiança.
6. Faça a reconciliação em **Finanças** todas as semanas: tem de dizer "As contas batem certo".

---

## Passo 8: publicar nas lojas

1. Build final: `eas build --profile production --platform all`, depois `eas submit`.
2. Prepare para cada loja:
   - nome, descrição, capturas de ecrã e ícone;
   - ligação da **Política de Privacidade** e da **página de eliminação de conta** (Passo 4);
   - **localização em segundo plano**: as duas lojas pedem justificação. A Google pede também um
     **vídeo curto** a mostrar o Modo Motorista. Explique: "só no Modo Motorista, enquanto está
     disponível, para receber passageiros próximos".
   - formulário de **segurança dos dados** (Google) e "etiquetas de privacidade" (Apple): que
     dados recolhe (telefone, nome, localização, fotos de documentos) e para quê;
   - **conta de revisão** (Passo 4).
3. A primeira revisão pode demorar de alguns dias a 2 semanas, e é normal haver pedidos de
   correção.
4. Lance primeiro numa só cidade. Aumente o valor `MIN_APP_VERSION` só quando quiser obrigar todos
   a atualizar.

---

## Passo 9: depois do lançamento

- **Todos os dias:** painel **Segurança** (SOS em aberto) e **Suporte**.
- **Todas as semanas:** reconciliação em Finanças, motoristas com documentos a caducar,
  relatórios.
- **Todos os meses:** teste **recuperar uma cópia de segurança** da base de dados num ambiente à
  parte (uma cópia que nunca foi testada pode não funcionar). Reveja quem tem acesso ao painel e à
  cloud, e desligue quem saiu.
- **Todos os anos (ou se suspeitar de fuga):** troque as chaves (JWT, OTP, encriptação, Maps, SMS).
- Mantenha um **ambiente de testes** separado (com `NODE_ENV=staging`) para experimentar
  alterações antes de as pôr em produção.

---

## Resumo: lista de verificação final

- [ ] Empresa, licença de transporte e parecer de proteção de dados
- [ ] Termos, Política de Privacidade (em endereço público) e contrato de motoristas
- [ ] Parecer sobre créditos (até lá: desligados)
- [ ] Fornecedor de SMS escolhido e ligado 🧑‍💻
- [ ] Conta de revisão para as lojas e página web de eliminação de conta 🧑‍💻
- [ ] Cloud criada, com cópias de segurança automáticas, encriptação e alertas
- [ ] Segredos **só** no cofre, e chaves novas de produção
- [ ] Chave do Google Maps restringida, com orçamento e alerta
- [ ] Primeiro Super Admin com código de autenticação guardado
- [ ] Gestão da equipa e de países no painel (ou feita pelo programador) 🧑‍💻
- [ ] País, cidades, preços, imposto e comissão configurados
- [ ] Piloto fechado concluído e reconciliação a bater certo
- [ ] Apps aprovadas na Google Play e na App Store
