# RoleSpring

**An AI-Powered Career Intelligence, Skill Matching and Personalized Roadmap Platform**

RoleSpring helps students and job seekers make informed career decisions through AI-powered resume analysis, skill assessment, job matching, career prediction, and personalized career guidance.

## Key Features

- **Resume Analyzer:** Analyze resumes and identify strengths and areas for improvement.
- **Career Roadmap:** Generate personalized learning paths for career goals.
- **Mock Interview:** Practice interview questions and receive AI-powered feedback.
- **Job Explorer:** Explore opportunities and evaluate candidate-job compatibility.
- **Skill Gap Analysis:** Identify missing skills and areas for professional development.
- **AI/ML Career Intelligence:** Integrate NLP, machine learning, and deep learning for career-related insights.

## Technology Stack

- Frontend: React, TypeScript, Vite, Tailwind CSS
- Backend: Node.js, Express
- AI: Google Gemini API
- AI/ML development: Python, NLP, Machine Learning, Deep Learning

## Getting Started

### Prerequisites
- Node.js 20 or later
- Gemini API key

### Installation

```bash
npm install
```

Configure your Gemini API key in your local environment.

### Run locally

```bash
npm run dev
```

## Project Structure

- `src/` – Frontend application
- `ai_service/` – AI/ML modules and shared contracts
- `server.ts` – Backend application
- `.ebextensions/` – AWS Elastic Beanstalk configuration

## Deployment

Refer to [DEPLOYMENT.md](DEPLOYMENT.md) for deployment instructions.

## Security

Never commit real API keys, credentials, or environment files. Use environment variables for sensitive configuration.