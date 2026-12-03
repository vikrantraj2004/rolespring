export interface User {
  id: string;
  name: string;
  email: string;
  targetRole?: string;
  skills?: string[];
  createdAt: string;
}

export interface CareerPhase {
  phaseTitle: string;
  duration: string;
  description: string;
  skillsToLearn: string[];
  recommendedResources: { title: string; type: 'course' | 'article' | 'book'; url?: string }[];
  actionItems: string[];
}

export interface CareerRoadmap {
  role: string;
  overview: string;
  estimatedTime: string;
  difficulty: 'Beginner' | 'Intermediate' | 'Advanced';
  phases: CareerPhase[];
}

export interface ResumeFeedback {
  overallScore: number;
  grammarRating: string;
  impactScore: number;
  critique: string;
  improvedBulletPoints: { original: string; improved: string; reason: string }[];
  suggestedKeywords: string[];
}

export interface InterviewMessage {
  id: string;
  sender: 'interviewer' | 'user';
  text: string;
  timestamp: string;
  feedback?: {
    score: number;
    positives: string[];
    improvements: string[];
    sampleAnswer: string;
  };
}

export interface JobMatch {
  id: string;
  title: string;
  company: string;
  matchPercentage: number;
  salaryRange: string;
  requiredSkills: string[];
  missingSkills: string[];
  location: string;
  description: string;
}
