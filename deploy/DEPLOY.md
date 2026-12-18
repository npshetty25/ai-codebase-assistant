# Hosting

There are two ways to host the app:

- **[Free, no card: Render + MongoDB Atlas](#free-no-card-render--mongodb-atlas)**: about 20 minutes, nothing to maintain.
- **[Your own server](#your-own-server-any-vps)**: any Linux machine with Docker, with HTTPS through Caddy.

## Free, no card: Render + MongoDB Atlas

| Piece | Where | Free plan |
|---|---|---|
| Website, API, C++ analyzer | Render web service `aica-app` | 512 MB RAM, sleeps after 15 min idle |
| AI service (keyword search + Groq) | Render web service `aica-ai` | 512 MB RAM, sleeps after 15 min idle |
| Database (users, projects, files, chats, search indexes) | MongoDB Atlas | 512 MB storage |
| Language model | Groq | free daily quota |

None of these asks for a card. Everything is stored in MongoDB, so restarts lose nothing.

### 1. Groq key

Create a free key at https://console.groq.com/keys.

### 2. MongoDB Atlas

1. Sign up at https://www.mongodb.com/cloud/atlas/register. Google or GitHub sign-in works.
2. Create a cluster and choose **Free**. Pick a region close to the Render region you'll use (Frankfurt, Oregon, Ohio, Virginia or Singapore).
3. **Database Access** → **Add New Database User**. Choose a username and password, and use letters and digits only so the password needs no escaping in the URI.
4. **Network Access** → **Add IP Address** → **Allow access from anywhere** (`0.0.0.0/0`).
   - Render's free services have no fixed IP address, so this is required. The password still protects the database.
5. **Connect** → **Drivers**, then copy the connection string.
   - Put your password in it, and add a database name before the `?`, like this: `mongodb+srv://me:PASSWORD@cluster0.abcde.mongodb.net/aica?retryWrites=true&w=majority`

### 3. Render

1. Sign up at https://dashboard.render.com/register with GitHub.
2. **New** → **Blueprint**, then choose this repository. Render reads [`render.yaml`](../render.yaml) and lists the two services.
3. Fill in the values it asks for:

   | Setting | Value |
   |---|---|
   | `GROQ_API_KEY` | the key from step 1 |
   | `MONGO_URI` (asked twice, once per service) | the Atlas connection string from step 2, the same for both |
   | `AI_SERVICE_URL` | `https://aica-ai.onrender.com` |
   | `GITHUB_TOKEN` | optional, leave empty |

4. Click **Apply**. The first build takes about 10 minutes.
5. Open the **aica-ai** service and check its address at the top.
   - If it isn't exactly `https://aica-ai.onrender.com` (Render adds a suffix when a name is taken), edit `AI_SERVICE_URL` in **aica-app → Environment** to match.

Then open the **aica-app** address (`https://aica-app.onrender.com` or similar), create your account, upload a project, click **Index project** on the Search tab, and ask away.

Render redeploys automatically whenever you push to `main`.

### Good to know

- **Sleeping.** After 15 minutes with no visitors, both services sleep. The next visit takes about a minute to load, and the AI service wakes at the same time.
- **Free hours.** Render's free plan gives 750 instance hours a month for the whole account. Two services that sleep when idle normally stay within it. If the limit runs out, the services stop until the next month.
- **Storage.** Atlas's 512 MB holds each project's files about twice, once as files and once in the search index. That's room for dozens of typical projects. Delete old ones in the app to free space.
- **The AI quota is shared.** Everyone who signs up uses your Groq quota. Share the link with people you trust.
- **If something fails**, open the service in Render → **Logs**:

  | Symptom | Check |
  |---|---|
  | `MongoServerSelectionError` | Atlas Network Access (step 2.4) and the password in the URI |
  | "AI service unreachable" | `AI_SERVICE_URL` (step 3.5) |
  | AI answers fail | `GROQ_API_KEY` on aica-ai |

## Your own server (any VPS)

On any Linux server with Docker (2 GB of RAM is plenty now), the whole stack runs behind [Caddy](https://caddyserver.com), which gets the HTTPS certificate automatically. Only ports 80 and 443 are open.

1. Open ports 80 and 443 in the provider's firewall.
2. Install Docker:

   ```sh
   curl -fsSL https://get.docker.com | sudo sh
   sudo usermod -aG docker $USER   # then log out and back in
   ```

3. Get the code and configure it:

   ```sh
   git clone https://github.com/npshetty25/ai-codebase-assistant.git
   cd ai-codebase-assistant
   cp .env.example .env
   openssl rand -hex 48   # run twice: JWT_SECRET and AI_SERVICE_TOKEN
   nano .env              # GROQ_API_KEY, JWT_SECRET, AI_SERVICE_TOKEN, DOMAIN
   ```

   `DOMAIN` is your domain or, with no domain, your IP with dashes plus `.sslip.io`. For example, `203.0.113.7` becomes `203-0-113-7.sslip.io`.

4. Start it:

   ```sh
   docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
   ```

   Then open `https://<DOMAIN>`.

5. **Update** with `git pull`, then run the same command again.
6. **Back up nightly.** Add this with `crontab -e`:

   ```
   0 3 * * * /home/ubuntu/ai-codebase-assistant/deploy/backup.sh >> /home/ubuntu/backup.log 2>&1
   ```

   It dumps the database into `backups/` and keeps the last 7.

**Oracle Cloud's Always Free plan** (2 Arm cores, 12 GB of RAM, $0) works well for this but needs a card for identity checks. On its Ubuntu images, also open the ports in the server's own firewall:

```sh
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
sudo netfilter-persistent save
```
