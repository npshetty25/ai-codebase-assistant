# Host it for free on Oracle Cloud

Oracle Cloud's **Always Free** plan gives you an Arm server with **2 CPU cores and 12 GB of RAM**
for as long as you use it. That's enough for the whole stack: MongoDB, the AI service with its
embedding model, the Node server and the React app. The AI itself is free too, through Groq.

When you're done, the app runs at `https://<your-domain>` with a real HTTPS certificate.

Expect about 30–45 minutes, most of it waiting for the first build.

## 1. Get the keys

- **Groq** (the AI): create a key at https://console.groq.com/keys.
- **GitHub token** (optional): it raises the limit for importing repos. Make one at https://github.com/settings/tokens. A classic token with no scopes is enough.

## 2. Create the Oracle account

1. Sign up at https://www.oracle.com/cloud/free/.
   - Oracle asks for a card to check your identity. Always Free resources aren't charged.
2. Choose your **home region** carefully, because you can't change it later.
   - Free Arm servers sometimes run out in busy regions. A less popular region near you is often easier.

## 3. Create the server

In the Oracle Console, go to **Compute → Instances → Create instance**.

1. **Image**: Canonical Ubuntu 24.04. Pick the build marked for aarch64/Arm.
2. **Shape**: Ampere → `VM.Standard.A1.Flex`, with **2 OCPUs and 12 GB memory**.
   - That's the current Always Free maximum. Asking for more than that gets the server disabled.
3. **Networking**: keep the defaults (a new public subnet) and make sure **Assign a public IPv4 address** is on.
4. **SSH keys**: upload your public key, or download the generated private key and keep it safe.
5. **Boot volume**: 100 GB is plenty (200 GB in total is free).
6. Click **Create**.
   - If you get *"Out of host capacity"*, try another availability domain, or try again later.

Write down the server's **public IP address**.

## 4. Open ports 80 and 443

Two firewalls need opening.

**Oracle's firewall.** Go to the instance → its subnet → **Security List** → **Add Ingress Rules**, and add three rules:

| Source CIDR | Protocol | Destination port |
|---|---|---|
| `0.0.0.0/0` | TCP | 80 |
| `0.0.0.0/0` | TCP | 443 |
| `0.0.0.0/0` | UDP | 443 |

**The server's own firewall.** Oracle's Ubuntu images block everything except SSH. SSH in with `ssh ubuntu@<public-ip>`, then run:

```sh
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
sudo iptables -I INPUT 6 -m state --state NEW -p udp --dport 443 -j ACCEPT
sudo netfilter-persistent save
```

## 5. Install Docker

```sh
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker ubuntu
exit   # log out and SSH back in so the group change applies
```

## 6. Get the code and configure it

```sh
git clone https://github.com/npshetty25/ai-codebase-assistant.git
cd ai-codebase-assistant
cp .env.example .env
openssl rand -hex 48   # run twice: one value for JWT_SECRET, one for AI_SERVICE_TOKEN
nano .env
```

If the repository is private, clone it with a token instead: `git clone https://<token>@github.com/...`.

Fill these in `.env`:

| Setting | Value |
|---|---|
| `GROQ_API_KEY` | the key from step 1 |
| `JWT_SECRET` | the first random value |
| `AI_SERVICE_TOKEN` | the second random value |
| `DOMAIN` | your domain, **or** your IP with dashes plus `.sslip.io`. For example, IP `203.0.113.7` becomes `203-0-113-7.sslip.io` |
| `GITHUB_TOKEN` | optional, from step 1 |

The production file sets `CLIENT_URL`, `PUBLIC_SERVER_URL` and the cookie settings from `DOMAIN`, so you don't need to change those.

**About the domain.** sslip.io needs no sign-up: any name built from an IP points back to that IP, and Caddy gets a free certificate for it. For a name of your own, either:

- point a domain's DNS `A` record at the IP, or
- get a free subdomain from https://www.duckdns.org.

## 7. Start it

```sh
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
```

The first build takes 10–20 minutes. Then:

1. Open `https://<DOMAIN>` and create your account.
2. The first indexing is slower, because the AI service downloads the embedding model once (about 90 MB).

Useful commands:

```sh
docker compose -f docker-compose.yml -f docker-compose.prod.yml ps        # what's running
docker compose -f docker-compose.yml -f docker-compose.prod.yml logs -f   # live logs
```

To save typing, add `alias dc='docker compose -f docker-compose.yml -f docker-compose.prod.yml'` to `~/.bashrc`.

## 8. Updates and backups

**To update** after pushing new code:

```sh
git pull && docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
```

**Nightly backups.** `deploy/backup.sh` backs up the database and the uploaded projects into `backups/` and keeps the last 7. To run it every night, run `crontab -e` and add:

```
0 3 * * * /home/ubuntu/ai-codebase-assistant/deploy/backup.sh >> /home/ubuntu/backup.log 2>&1
```

For off-server copies, download them now and then: `scp -r ubuntu@<ip>:ai-codebase-assistant/backups .`

## Good to know

- **Idle servers can be reclaimed.** Oracle may stop an Always Free server that sits almost unused for 7 days.
  - Using the app regularly avoids this.
  - Upgrading the account to Pay As You Go also avoids it, and stays free as long as you remain within the Always Free limits. Set a budget alert if you do.
- **The free AI quota is shared.** Everyone who signs up uses your Groq quota, and Groq's free limits are small. Share the link with people you trust, or keep sign-ups private.
- **If something fails:**

  | Symptom | Check |
  |---|---|
  | The site doesn't load | Step 4's firewall rules |
  | The certificate isn't issued | That `DOMAIN` really points at this IP, then `logs caddy` |
  | AI answers fail | `logs ai-service`. A missing `GROQ_API_KEY` is reported there |
