# Preparar o ambiente de demonstração

> **Atalho para um só computador:** o script `node scripts/demo-local.mjs` faz os passos 1 a 5
> sozinho. Veja [`../TESTAR-NO-TELEMOVEL.md`](../TESTAR-NO-TELEMOVEL.md).

O **modo de demonstração** é uma versão do VRUMBORA com dados fictícios, para mostrar a
instituições sem precisar de SMS reais. Tem quatro regras de segurança, verificadas pelo próprio
sistema:

- **Recusa arrancar em produção** (`NODE_ENV=production`) com o modo de demonstração ligado.
- Os códigos de entrada não vão por SMS. Ficam numa **caixa de demonstração** que só o Super Admin
  vê no painel (**Códigos de demonstração**), e cada consulta fica no registo de auditoria.
- As contas da equipa recebem **palavras-passe aleatórias** criadas na hora. Nada fica escrito no
  código.
- A folha de acessos é gerada num ficheiro `*.local.md`, que o Git ignora.

> Use **uma base de dados só para a demonstração**. O script recusa correr se a demonstração já
> tiver sido criada, mas nunca o aponte para a base de dados real.

---

## 1. Configuração (ficheiro `.env` da API)

Parta do `.env` criado por `node scripts/generate-dev-secrets.mjs` (o README explica) e mude ou
acrescente:

```bash
NODE_ENV=staging                 # nunca "production"
DEMO_MODE=true
OTP_DEFAULT_PROVIDER=demo-inbox
DATABASE_URL=postgres://…/vrumbora_demo   # base de dados SÓ para a demonstração
REDIS_URL=redis://…/3                     # base Redis separada
```

No painel de administração (Next.js):

```bash
DEMO_MODE=true                   # mostra o menu "Códigos de demonstração"
DISPLAY_TIME_ZONE=Africa/Luanda  # datas e "hoje" na hora local (qualquer fuso IANA)
API_URL=http://localhost:3000
```

## 2. Criar a base de dados e o Super Admin

```bash
cd apps/api
pnpm db:migrate
ADMIN_SEED_EMAIL=… ADMIN_SEED_PASSWORD='…' pnpm db:seed   # mostra o código de autenticação UMA vez
pnpm build && pnpm start                                    # a API tem de estar a correr
```

Guarde o código `otpauth://…` numa app de autenticação (Google ou Microsoft Authenticator).

## 3. Criar os dados de demonstração

Com a API a correr, noutro terminal:

```bash
cd apps/api
pnpm demo:seed
# ou, para escolher onde fica a folha de acessos:
DEMO_ACCESS_FILE=/caminho/privado/demo-access.local.md pnpm demo:seed
```

Demora alguns minutos. Usa a API real, por isso tudo passa pelas mesmas regras que em produção:

- 5 contas da equipa (Operações, Suporte, Finanças, Análise, Verificação), cada uma com
  palavra-passe e código de autenticação próprios;
- 15 motoristas aprovados (Económico, Conforto, Moto) e 46 passageiros, todos fictícios;
- cerca de 30 dias de viagens: negociações, cancelamentos, promoções, troco em créditos,
  avaliações, favoritos, pedidos de suporte, um SOS resolvido e denúncias;
- promoções `BEMVINDO` e `LUANDA10`, e créditos ligados para o país.

No fim, o script escreve a **folha de acessos** (`demo-access.local.md`), com permissões só
para o seu utilizador. **Não a envie por email nem a coloque no GitHub.**

> Limitação conhecida: as viagens têm datas dos últimos 30 dias, mas os lançamentos
> contabilísticos ficam com a data do dia em que o script correu. Isto acontece porque a
> contabilidade não permite alterar datas.

## 4. Abrir o painel

```bash
cd apps/admin
pnpm build
DEMO_MODE=true DISPLAY_TIME_ZONE=Africa/Luanda API_URL=http://localhost:3000 PORT=3001 pnpm start
```

Abra `http://localhost:3001` e entre como Super Admin.

## 5. A app no telemóvel

O telemóvel tem de chegar à API. Pode usar uma de duas formas:

- **Na mesma rede Wi-Fi (mais simples):** descubra o IP do portátil (por exemplo `192.168.1.20`) e
  arranque a app com
  `cd apps/mobile && EXPO_PUBLIC_API_URL=http://192.168.1.20:3000 pnpm start`.
  Depois leia o QR code com a app **Expo Go** (Android) ou com a câmara (iPhone). Em redes
  públicas ou de hotel, que bloqueiam ligações entre aparelhos, use antes a opção seguinte.
- **Com a API num servidor (mais fiável):** coloque a API num servidor com endereço `https://`
  (veja o guia de lançamento) e instale uma versão de teste da app criada com o **EAS Build** (distribuição interna), com
  `EXPO_PUBLIC_API_URL` apontada para esse endereço.

Na app, entre com os telefones da folha de acessos (Ana Paula e João Manuel). O código de entrada
aparece no painel, em **Códigos de demonstração**.

## 6. Começar de novo

Para repor a demonstração, apague e recrie a base de dados da demonstração (e limpe a base Redis
da demonstração). Depois repita os passos 2 e 3.

## 7. Lista de verificação (no dia antes)

- [ ] Painel abre, e **Finanças** mostra "As contas batem certo".
- [ ] **Códigos de demonstração** mostra um código quando se pede entrada na app.
- [ ] Os dois telemóveis entram, e o motorista consegue ficar disponível.
- [ ] Uma viagem de teste vai do pedido ao fim.
- [ ] Baterias carregadas, e há um plano B sem rede (as imagens em [`imagens/`](imagens/)).
