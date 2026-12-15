# Testar a app no telemóvel (com o seu computador)

Este guia põe o VRUMBORA a funcionar **no seu computador**, com dados de demonstração. Depois
abre a app no telemóvel com a **Expo Go**. Não precisa de cloud nem de SMS.

> O telemóvel e o computador têm de estar **no mesmo Wi-Fi**. Redes de hotel ou públicas
> costumam bloquear isto; em casa ou no escritório funciona.

---

## 1. Instalar os programas (só uma vez)

Instale estes 3 programas no computador, com as opções que vêm por defeito:

| Programa | Onde | Para quê |
|---|---|---|
| **Git** | `git-scm.com` → Download | Descarregar o projeto do GitHub |
| **Node.js** (versão **LTS**, 22 ou mais recente) | `nodejs.org` | Correr o sistema |
| **Docker Desktop** | `docker.com/products/docker-desktop` | A base de dados |

Depois de instalar o Docker Desktop, **abra-o** e espere até aparecer "Engine running". Pode
pedir para reiniciar o computador.

Abra o **cmd** (tecla Windows, escreva `cmd`, Enter) e escreva:

```
npm install -g pnpm@10
```

## 2. Descarregar o projeto (só uma vez)

No cmd:

```
cd %USERPROFILE%
git clone https://github.com/ninoferreiraneto-creator/Vrumbora.git
cd Vrumbora
```


## 3. Preparar a demonstração (só uma vez, ~10 a 15 minutos)

```
node scripts/demo-local.mjs preparar
```

O script faz tudo sozinho: instala, constrói o sistema, cria a base de dados e preenche-a com
passageiros, motoristas e viagens fictícios. No fim, aparecem dois ficheiros na pasta `Vrumbora`:

- **`ACESSOS-DEMO.local.md`**: o email e a palavra-passe do Super Admin (o painel).
- **`ACESSOS-DEMO-QR.local.html`**: abra com duplo clique e leia o QR com o **Google
  Authenticator** ou o **Microsoft Authenticator** no telemóvel. Esta app dá o código de 6
  números que o painel pede para entrar.
- **`demo-access.local.md`**: os telefones da passageira e do motorista de demonstração.

> Estes ficheiros têm palavras-passe. Não os envie a ninguém. O Git ignora-os (nunca vão para o
> GitHub).

## 4. Arrancar (sempre que quiser testar)

1. Abra o **Docker Desktop** e espere por "Engine running".
2. No cmd, dentro da pasta `Vrumbora`:

   ```
   cd %USERPROFILE%\Vrumbora
   node scripts/demo-local.mjs iniciar
   ```

3. Se o Windows perguntar se o Node pode usar a rede, escolha **Redes privadas** e **Permitir**.
4. Aparece um **QR code** no cmd.

**No computador:** abra `http://localhost:3001` no navegador e entre como Super Admin (email,
palavra-passe e o código da app de autenticação).

**No telemóvel:**
1. Abra a **Expo Go** e toque em **Scan QR code** (no iPhone, use a câmara).
2. A app VRUMBORA abre (a primeira vez demora 1 a 2 minutos).
3. Entre com o telefone da passageira de `demo-access.local.md`.
4. O código de entrada **não chega por SMS**: aparece no painel, em **Códigos de demonstração**.

Para testar uma viagem completa, precisa de um segundo telemóvel para o motorista (ou de sair
e entrar com o telefone do motorista). O passo a passo da viagem está em
[`apresentacao/ROTEIRO-DEMONSTRACAO.md`](apresentacao/ROTEIRO-DEMONSTRACAO.md).

**Para parar:** no cmd, carregue em `Ctrl+C`.

## 5. Se algo correr mal

| O que aparece | O que fazer |
|---|---|
| "O Docker não está a correr" | Abra o Docker Desktop e espere por "Engine running". |
| "Falta o pnpm" | Escreva `npm install -g pnpm@10` e repita. |
| A Expo Go fica a carregar ou diz "Could not connect" | Confirme que o telemóvel está no mesmo Wi-Fi. Se o computador tiver várias redes, use `node scripts/demo-local.mjs iniciar --ip 192.168.x.x` com o endereço do Wi-Fi (veja com `ipconfig`). |
| A app entra mas diz que não há ligação ao servidor | A firewall do Windows bloqueou o Node: Definições → Firewall → Permitir uma app → Node.js → marque "Privada". |
| A Expo Go diz que a versão do projeto não é suportada | Atualize a Expo Go na loja. Se continuar, diga ao programador: é preciso alinhar a versão do Expo. |
| Quer começar do zero | `node scripts/demo-local.mjs repor` e depois `preparar` outra vez. |

## O que funciona e o que não funciona na Expo Go

- ✅ Entrar, pedir viagem, negociar o preço, o motorista aceitar, acompanhar, terminar, avaliar,
  SOS, favoritos e créditos.
- ⚠️ **Notificações push** não funcionam na Expo Go. Precisam de uma versão de teste criada com o
  EAS (passo 7 do guia de lançamento). A app continua a funcionar: os pedidos aparecem quando a
  app está aberta.
- ⚠️ As distâncias são **estimativas** (sem Google Maps). Os preços são os de demonstração.
