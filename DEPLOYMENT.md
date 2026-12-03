# RoleSpring — AWS Deployment Guide (Elastic Beanstalk, no database)

This build has no backend database — login is a browser-only demo (localStorage),
so there's nothing to provision except Gemini API access. Simplest possible deploy.

## 1. Apna Gemini API key le lo

https://aistudio.google.com/apikey se copy karo (jo pehle CareerPilot AI mein use kiya tha wahi chalega).

## 2. Local check (optional)

```bash
npm install
cp .env.example .env
# .env mein GEMINI_API_KEY fill karo
npm run dev
# http://localhost:3000 pe test karo
```

## 3. AWS Elastic Beanstalk CLI install karo

```bash
pip install awsebcli --upgrade --user
# ya
brew install awsebcli   # Mac
```

`aws configure` se credentials already set honi chahiye.

## 4. EB application initialize karo

Project root (`RoleSpring/`) mein:

```bash
eb init
```
- Region: `ap-south-1` (Mumbai)
- Application name: `RoleSpring`
- Platform: **Node.js** (latest, Amazon Linux 2023)

## 5. Environment banao aur deploy karo

```bash
eb create anshu-careerai-env
```

`.ebextensions/01_build.config` deploy hote hi `npm run build` khud chala dega
(`NPM_USE_PRODUCTION: false` bhi set hai taaki `vite`/`esbuild`/`typescript`
jaise devDependencies build ke liye install ho jayein).

## 6. Gemini key set karo

```bash
eb setenv GEMINI_API_KEY="your-real-gemini-key"
```

## 7. Verify karo

```bash
eb open
```


## 8. Future updates deploy karna

```bash
eb deploy
```

## 9. Logs dekhna

```bash
eb logs
```

---

### Important caveat — yeh production-grade auth NAHI hai

Login/signup **poora client-side hai**, localStorage mein store hota hai:
- Passwords plaintext mein browser mein save hote hain (koi bhi devtools se dekh sakta hai)
- Server kabhi verify nahi karta credentials
- Ek browser ke users doosre browser mein nahi dikhte (no shared backend)
- Data clear ho jayega agar user browser cache/localStorage clear kare

Agar future mein real multi-user accounts, cross-device login, ya persistent
history chahiye ho, tab hume wapas ek real database (MongoDB Atlas/DynamoDB/RDS)
+ server-side JWT auth add karna hoga — bata dena, main add kar dunga.

### Troubleshooting

- **502/504 / health check failing**: App `process.env.PORT` pe listen kar raha hai (already fixed in `server.ts`), so yeh normally nahi hona chahiye.
- **Gemini AI calls "fallback simulation mode" mein**: `GEMINI_API_KEY` set nahi hui — `eb setenv` se check karo.
- **Build fail ho raha EB pe**: `NPM_USE_PRODUCTION: false` `.ebextensions/01_build.config` mein hona chahiye, warna devDependencies (vite/esbuild) install hi nahi hote aur build fail ho jata hai.
