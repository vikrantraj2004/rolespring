export interface User {
  id: string;
  name: string;
  email: string;
  avatarUrl?: string | null;
  targetRole?: string;
  experienceLevel?: string;
  skills?: string[];
  learningGoals?: string[];
  completedGoalsCount?: number;
  practiceRuns?: number;
  createdAt: string;
  updatedAt?: string;
}

export interface BackendAuthUser {
  id: string;
  name: string;
  email: string;
  avatarUrl?: string | null;
  targetRole?: string;
  experienceLevel?: string;
  skills?: string[];
  learningGoals?: string[];
  completedGoalsCount?: number;
  practiceRuns?: number;
  createdAt: string;
  updatedAt?: string;
}

export interface AuthRegisterRequest {
  name: string;
  email: string;
  password: string;
  targetRole?: string;
  experienceLevel?: string;
  skills?: string[];
  learningGoals?: string[];
  rememberMe?: boolean;
}

export interface AuthLoginRequest {
  email: string;
  password: string;
  rememberMe?: boolean;
}

export interface AuthUserResponse {
  success: boolean;
  user: BackendAuthUser;
}

export interface AuthLogoutResponse {
  success: boolean;
  message: string;
}

export interface ForgotPasswordRequest {
  email: string;
}

export interface ForgotPasswordResponse {
  success: boolean;
  message: string;
}

export interface ResetPasswordRequest {
  token: string;
  newPassword: string;
}

export interface ResetPasswordResponse {
  success: boolean;
  message: string;
}

export interface ProfileUpdateRequest {
  name?: string;
  targetRole?: string;
  experienceLevel?: string;
  skills?: string[];
  learningGoals?: string[];
}

export interface ProfileResponse {
  success: boolean;
  profile: BackendAuthUser;
}

export interface PaginatedResponse<T> {
  success?: boolean;
  items: T[];
  total: number;
  limit: number;
  offset: number;
}

export interface PersistedResumeListItem {
  id: string;
  userId: string;
  targetRole: string;
  resumePreview: string;
  resumeCharacterCount: number;
  pdfFilename: string | null;
  pdfPageCount: number | null;
  pdfCharacterCount: number | null;
  overallScore: number | null;
  impactScore: number | null;
  grammarRating: string | null;
  hasNlpResult: boolean;
  hasCareerPrediction: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PersistedResumeAnalysis {
  id: string;
  userId: string;
  targetRole: string;
  resumeText: string;
  pdfFilename: string | null;
  pdfPageCount: number | null;
  pdfCharacterCount: number | null;
  feedback: ResumeFeedback | null;
  nlpResult: NlpOutput | null;
  careerPrediction: CareerPredictionResponse | null;
  createdAt: string;
  updatedAt: string;
}

export interface SaveResumeAnalysisRequest {
  targetRole: string;
  resumeText: string;
  pdfFilename?: string | null;
  pdfPageCount?: number | null;
  pdfCharacterCount?: number | null;
  feedback?: ResumeFeedback | null;
  nlpResult?: NlpOutput | null;
  careerPrediction?: CareerPredictionResponse | null;
}

export interface PersistedCareerRoadmap {
  id: string;
  userId: string;
  role: string;
  overview: string;
  estimatedTime: string;
  difficulty: 'Beginner' | 'Intermediate' | 'Advanced' | string;
  experienceLevel: string;
  phases: CareerPhase[];
  checkedActions: Record<string, boolean>;
  createdAt: string;
  updatedAt: string;
}

export interface SaveCareerRoadmapRequest {
  role: string;
  overview: string;
  estimatedTime: string;
  difficulty: string;
  experienceLevel?: string;
  phases: CareerPhase[];
  checkedActions?: Record<string, boolean>;
}

export interface UpdateCareerRoadmapRequest {
  role?: string;
  overview?: string;
  estimatedTime?: string;
  difficulty?: string;
  experienceLevel?: string;
  phases?: CareerPhase[];
  checkedActions?: Record<string, boolean>;
}

export interface PersistedInterviewListItem {
  id: string;
  userId: string;
  role: string;
  currentQuestionIdx: number;
  sessionActive: boolean;
  messageCount: number;
  feedbackCount: number;
  averageScore: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface PersistedInterviewSession {
  id: string;
  userId: string;
  role: string;
  currentQuestionIdx: number;
  sessionActive: boolean;
  messages: InterviewMessage[];
  createdAt: string;
  updatedAt: string;
}

export interface SaveInterviewSessionRequest {
  role: string;
  currentQuestionIdx?: number;
  sessionActive?: boolean;
  messages: InterviewMessage[];
}

export interface UpdateInterviewSessionRequest {
  role?: string;
  currentQuestionIdx?: number;
  sessionActive?: boolean;
  messages?: InterviewMessage[];
}

export interface DashboardSummaryData {
  profile: BackendAuthUser;
  resumes: {
    totalCount: number;
    latest: {
      id: string;
      targetRole: string;
      pdfFilename: string | null;
      pdfPageCount: number | null;
      pdfCharacterCount: number | null;
      overallScore: number | null;
      impactScore: number | null;
      grammarRating: string | null;
      createdAt: string;
      updatedAt: string;
    } | null;
  };
  roadmap: {
    totalCount: number;
    latest: {
      id: string;
      role: string;
      estimatedTime: string;
      difficulty: string;
      experienceLevel: string;
      phaseCount: number;
      totalActions: number;
      completedActions: number;
      completedPhases: number;
      progressPercentage: number;
      createdAt: string;
      updatedAt: string;
    } | null;
  };
  interviews: {
    totalSessions: number;
    activeSessions: number;
    completedSessions: number;
    practiceRuns: number;
    latest: {
      id: string;
      role: string;
      currentQuestionIdx: number;
      sessionActive: boolean;
      createdAt: string;
      updatedAt: string;
    } | null;
  };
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

export interface GenerateRoadmapRequest {
  role: string;
  currentSkills: string[];
  experienceLevel: string;
  learningGoals?: string[];
  marketMissingSkills?: string[];
  canonicalSkills?: string[];
  careerPrediction?: CareerPredictionResponse | null;
}

export interface GenerateRoadmapResponse {
  roadmap: CareerRoadmap;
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

export type CareerCategoryId =
  | 'software_engineer'
  | 'ai_ml_engineer'
  | 'product_manager'
  | 'data_analyst'
  | 'ux_ui_designer'
  | 'consultant'
  | 'finance_associate';

export type ExperienceLevel =
  | 'entry_level'
  | 'junior'
  | 'mid_level'
  | 'senior'
  | 'lead'
  | 'unknown';

export interface CareerCategoryInfo {
  career_category_id: CareerCategoryId;
  display_name: string;
}

export interface JobRecord {
  job_id: string;
  source: string;
  original_job_id?: string | null;
  title: string;
  description: string;
  career_category_id: CareerCategoryId;
  required_skills: string[];
  experience_level: ExperienceLevel;
  language: string;
  collected_at: string;
  source_url?: string | null;
  company?: string | null;
  location?: string | null;
  employment_type?: string | null;
  salary_min?: number | null;
  salary_max?: number | null;
  salary_currency?: string | null;
}

export interface JobsQueryParams {
  category?: string;
  experience_level?: ExperienceLevel | '';
  skill?: string;
  location?: string;
  q?: string;
  limit?: number;
  offset?: number;
}

export interface JobsListResponse {
  total: number;
  limit: number;
  offset: number;
  jobs: JobRecord[];
  categories: CareerCategoryInfo[];
  skill_labels: Record<string, string>;
  source: string;
}

export interface AiHealthResponse {
  status: 'ok' | 'degraded';
  service: string;
  version: string;
  nlp: {
    ready: boolean;
    pipeline_version: string | null;
    taxonomy_skill_count: number;
    tokenizer_backend: string | null;
    embedding_backend: string | null;
    error: string | null;
  };
  career_models: {
    ready: boolean;
    default_model_type: string;
    model_name?: string;
    model_version?: string;
    score_type?: string;
    trained_categories?: string[];
    missing_categories?: string[];
    caveat?: string;
    error: string | null;
  };
  job_catalog: {
    ready: boolean;
    source: string;
    record_count: number;
    categories_present: Record<string, number>;
    error: string | null;
  };
}

export interface NlpInput {
  document_id: string;
  document_type: 'resume' | 'job_description';
  language: string;
  text: string;
}

export interface ExtractedSkill {
  skill_id: string;
  canonical_name: string;
  matched_text: string;
  match_type: 'exact' | 'alias' | 'semantic';
  confidence: number;
  evidence: string;
  start_char?: number;
  end_char?: number;
}

export interface NlpOutput {
  document_id: string;
  extracted_skills: ExtractedSkill[];
  unmapped_terms: string[];
  pipeline_version: string;
}

export interface PdfExtractionResponse {
  filename: string;
  file_size_bytes: number;
  page_count: number;
  character_count: number;
  extracted_text: string;
  truncated?: boolean;
}

export interface NormalizeSkillsRequest {
  skills: Array<string | Record<string, unknown>>;
  allow_fuzzy?: boolean;
  allow_semantic?: boolean;
}

export interface NormalizeSkillsResponse {
  normalized_skills: Array<{
    skill_id: string;
    canonical_name: string;
    matched_text: string;
    match_type: 'exact' | 'alias' | 'semantic';
    internal_method: 'exact' | 'alias' | 'fuzzy' | 'semantic';
    confidence: number;
  }>;
  canonical_skill_ids: string[];
  unmapped_terms: string[];
}

export interface SkillMatchRequest {
  candidate_skills: Array<string | Record<string, unknown>>;
  required_skills: Array<string | Record<string, unknown>>;
  include_semantic_relations?: boolean;
}

export interface RelatedSkillPair {
  candidate_skill_id: string;
  required_skill_id: string;
  similarity_score: number;
}

export interface SkillMatchOutput {
  matched_skills: string[];
  related_skills: RelatedSkillPair[];
  missing_skills: string[];
  match_percentage: number;
  matching_method: string;
  unmapped_candidate_skills?: string[];
  unmapped_required_skills?: string[];
}

export interface CareerPredictionRequest {
  text: string;
  language?: string;
  top_k?: number;
}

export interface CareerPredictionItem {
  career_category_id: CareerCategoryId;
  score: number;
}

export interface CareerPredictionResponse {
  predictions: CareerPredictionItem[];
  model_name: string;
  model_version: string;
  score_type: 'probability' | 'normalized_score' | 'decision_score';
}

export interface JobsMatchRequest {
  resume_text?: string;
  candidate_skills?: Array<string | Record<string, unknown>>;
  category?: string;
  experience_level?: ExperienceLevel;
  location?: string;
  q?: string;
  limit?: number;
  include_semantic_relations?: boolean;
  predict_career?: boolean;
  language?: string;
}

export interface JobRankingFactors {
  match_percentage: number;
  matched_skill_count: number;
  missing_skill_count: number;
  required_skill_count: number;
  related_skill_count: number;
  soft_skill_only: boolean;
}

export interface JobsMatchItem {
  job: JobRecord;
  skill_match: SkillMatchOutput;
  category_matches_prediction: boolean;
  ranking_score?: number;
  ranking_factors?: JobRankingFactors;
}

export interface JobsMatchResponse {
  candidate_profile: {
    canonical_skill_ids: string[];
    unmapped_skills: string[];
    extracted_skills: ExtractedSkill[];
    career_prediction: CareerPredictionResponse | null;
  };
  ranking_method?: string;
  total_candidates_evaluated: number;
  matches: JobsMatchItem[];
}
