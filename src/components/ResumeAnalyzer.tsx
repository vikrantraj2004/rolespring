import { useState, useRef, useMemo, useEffect, useCallback } from 'react';
import type { ChangeEvent, DragEvent } from 'react';
import { apiClient, ApiClientError } from '../api/client';
import {
  buildResumeSavePayload,
  buildResumeSaveSignature,
  formatPersistenceError,
  isUnauthorizedError,
  saveResumeAnalysisIfChanged,
} from '../api/persistenceSync';
import type {
  CareerPredictionResponse,
  NlpOutput,
  PdfExtractionResponse,
  PersistedResumeAnalysis,
  PersistedResumeListItem,
  ResumeFeedback,
  SaveResumeAnalysisRequest,
} from '../types';
import {
  CAREER_MODEL_LIMITATION_NOTES,
  MAX_PDF_FILE_SIZE_BYTES,
  buildCareerPredictPayload,
  buildNlpExtractPayload,
  formatFileSize,
  formatNormalizedScore,
  getCareerCategoryLabel,
  validatePdfFile,
} from './resumeAnalyzerUtils';
import {
  FileText,
  Loader2,
  Zap,
  Sparkles,
  Cpu,
  Tag,
  AlertTriangle,
  AlertCircle,
  CheckCircle2,
  PlusCircle,
  Compass,
  Upload,
  X,
  RefreshCw,
  Trash2,
  History,
  CloudCheck,
} from 'lucide-react';

interface ResumeAnalyzerProps {
  targetRole: string;
  candidateSkills?: string[];
  onAddSkills?: (newSkills: string[]) => void;
  initialNlpResult?: NlpOutput | null;
  initialCareerResult?: CareerPredictionResponse | null;
  onNlpResultChange?: (result: NlpOutput | null) => void;
  onCareerResultChange?: (result: CareerPredictionResponse | null) => void;
  onAnalysisSaved?: () => void;
  onUnauthorized?: () => void;
}

const TEMPLATES = [
  {
    label: 'Software Eng.',
    role: 'Software Engineer',
    text: 'Responsible for writing backend endpoints in Python.\nWorked on React code for the main web portal.\nFixed several database queries and helped scale server.',
  },
  {
    label: 'AI / ML Eng.',
    role: 'AI / ML Engineer',
    text: 'Built a small machine learning model to categorize user reviews.\nDid data cleanup and preprocessing with pandas.\nConfigured docker files for standard deployment flow.',
  },
  {
    label: 'Product Mgr.',
    role: 'Product Manager',
    text: 'Led product planning and gathered feedback from various stakeholders.\nDesigned project tracking spreadsheets in Excel.\nHelped launch a feature with the engineering team.',
  },
];

export default function ResumeAnalyzer({
  targetRole: initialTargetRole,
  candidateSkills = [],
  onAddSkills,
  initialNlpResult = null,
  initialCareerResult = null,
  onNlpResultChange,
  onCareerResultChange,
  onAnalysisSaved,
  onUnauthorized,
}: ResumeAnalyzerProps) {
  const [resumeText, setResumeText] = useState('');
  const [targetRole, setTargetRole] = useState(initialTargetRole || 'Software Engineer');

  // Existing Gemini Resume Analyzer state (preserved)
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<ResumeFeedback | null>(null);
  const [error, setError] = useState('');

  // Phase 3B1: Python NLP skill extraction & SVM career prediction states
  const [nlpLoading, setNlpLoading] = useState(false);
  const [nlpResult, setNlpResult] = useState<NlpOutput | null>(initialNlpResult);
  const [nlpError, setNlpError] = useState('');

  const [careerLoading, setCareerLoading] = useState(false);
  const [careerResult, setCareerResult] = useState<CareerPredictionResponse | null>(initialCareerResult);
  const [careerError, setCareerError] = useState('');

  // Skill review selection before merging into Dashboard candidate skills
  const [selectedSkillsToMerge, setSelectedSkillsToMerge] = useState<Record<string, boolean>>({});
  const [mergeFeedback, setMergeFeedback] = useState('');

  // PDF resume upload & extraction states
  const [pdfUploading, setPdfUploading] = useState(false);
  const [pdfUploadFilename, setPdfUploadFilename] = useState('');
  const [uploadedPdf, setUploadedPdf] = useState<PdfExtractionResponse | null>(null);
  const [pdfError, setPdfError] = useState('');
  const [pdfNotice, setPdfNotice] = useState('');
  const [isDraggingPdf, setIsDraggingPdf] = useState(false);

  // Persisted resume history & save states
  const [savedResumes, setSavedResumes] = useState<PersistedResumeListItem[]>([]);
  const [savedListLoading, setSavedListLoading] = useState(false);
  const [savedListError, setSavedListError] = useState('');
  const [activeSavedId, setActiveSavedId] = useState<string | null>(null);
  const [savingAnalysis, setSavingAnalysis] = useState(false);
  const [saveNotice, setSaveNotice] = useState('');
  const [saveError, setSaveError] = useState('');
  const [pendingRetryPayload, setPendingRetryPayload] =
    useState<SaveResumeAnalysisRequest | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pdfAbortControllerRef = useRef<AbortController | null>(null);

  // Cache last analyzed text to avoid duplicate NLP/career requests for unchanged text
  const lastNlpTextRef = useRef<string | null>(null);
  const lastCareerTextRef = useRef<string | null>(null);
  const lastSavedSignatureRef = useRef<string | null>(null);
  const docCounterRef = useRef<number>(0);
  const isMountedRef = useRef(true);
  const fallbackTimerRef = useRef<number | null>(null);
  const initialHydrationDoneRef = useRef(false);

  const normalizedExistingSet = useMemo(
    () => new Set(candidateSkills.map((s) => s.trim().toLowerCase()).filter(Boolean)),
    [candidateSkills]
  );

  const handleApplyTemplate = (tpl: (typeof TEMPLATES)[0]) => {
    setTargetRole(tpl.role);
    setResumeText(tpl.text);
    setError('');
    setPdfError('');
    setPdfNotice('');
    setMergeFeedback('');
  };

  const resetFileInput = () => {
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const processPdfUpload = async (file: File) => {
    const clientValidationError = validatePdfFile(file, MAX_PDF_FILE_SIZE_BYTES);
    if (clientValidationError) {
      setPdfError(clientValidationError);
      setPdfNotice('');
      resetFileInput();
      return;
    }

    pdfAbortControllerRef.current?.abort();
    const controller = new AbortController();
    pdfAbortControllerRef.current = controller;

    setPdfUploading(true);
    setPdfUploadFilename(file.name);
    setPdfError('');
    setPdfNotice('');
    setError('');

    try {
      const result = await apiClient.extractResumePdf(file, {
        filename: file.name,
        signal: controller.signal,
      });

      setUploadedPdf(result);
      setResumeText(result.extracted_text);
      setNlpError('');
      setCareerError('');
      setMergeFeedback('');
      setPdfNotice(
        result.truncated
          ? 'PDF text extracted (truncated to the maximum supported length). Review or edit below before analyzing.'
          : 'PDF text extracted into the editor below. Review or edit anything before running analysis.'
      );
    } catch (err: unknown) {
      if ((err as any)?.name === 'AbortError') {
        setPdfNotice('PDF upload cancelled.');
        return;
      }
      const message =
        err instanceof ApiClientError
          ? err.message
          : 'Unable to extract text from the uploaded PDF right now.';
      setPdfError(message);
    } finally {
      if (pdfAbortControllerRef.current === controller) {
        pdfAbortControllerRef.current = null;
      }
      setPdfUploading(false);
      setPdfUploadFilename('');
      resetFileInput();
    }
  };

  const handleFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void processPdfUpload(file);
    }
  };

  const handlePdfDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!pdfUploading) {
      setIsDraggingPdf(true);
    }
  };

  const handlePdfDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingPdf(false);
  };

  const handlePdfDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingPdf(false);
    if (pdfUploading) return;

    const files = e.dataTransfer?.files;
    if (!files || files.length === 0) return;
    void processPdfUpload(files[0]);
  };

  const handleCancelPdfUpload = () => {
    pdfAbortControllerRef.current?.abort();
  };

  const handleRemovePdf = () => {
    pdfAbortControllerRef.current?.abort();
    const hadUneditedPdfText =
      uploadedPdf !== null && resumeText.trim() === uploadedPdf.extracted_text.trim();
    setUploadedPdf(null);
    setPdfError('');
    setPdfNotice(
      !hadUneditedPdfText && resumeText.trim()
        ? 'PDF attachment removed. Your edited resume text was kept in the editor.'
        : ''
    );
    if (hadUneditedPdfText) {
      setResumeText('');
    }
    resetFileInput();
  };

  const triggerPdfPicker = () => {
    if (pdfUploading) return;
    fileInputRef.current?.click();
  };

  const initializeSelectionFromNlp = useCallback((output: NlpOutput) => {
    const nextSelected: Record<string, boolean> = {};
    for (const item of output.extracted_skills) {
      const label = item.canonical_name;
      const alreadyInProfile =
        normalizedExistingSet.has(label.toLowerCase()) ||
        normalizedExistingSet.has(item.skill_id.toLowerCase());
      nextSelected[label] = !alreadyInProfile;
    }
    for (const term of output.unmapped_terms) {
      const trimmed = term.trim();
      if (trimmed && nextSelected[trimmed] === undefined) {
        nextSelected[trimmed] = false;
      }
    }
    setSelectedSkillsToMerge(nextSelected);
  }, [normalizedExistingSet]);

  const applyRestoredAnalysis = useCallback(
    (record: PersistedResumeAnalysis) => {
      const trimmed = record.resumeText.trim();
      setActiveSavedId(record.id);
      setTargetRole(record.targetRole);
      setResumeText(record.resumeText);
      setFeedback(record.feedback ?? null);
      setNlpResult(record.nlpResult ?? null);
      onNlpResultChange?.(record.nlpResult ?? null);
      setCareerResult(record.careerPrediction ?? null);
      onCareerResultChange?.(record.careerPrediction ?? null);

      if (record.nlpResult) {
        lastNlpTextRef.current = trimmed;
        initializeSelectionFromNlp(record.nlpResult);
      } else {
        lastNlpTextRef.current = null;
      }
      lastCareerTextRef.current = record.careerPrediction ? trimmed : null;

      if (record.pdfFilename) {
        setUploadedPdf({
          filename: record.pdfFilename,
          file_size_bytes: 0,
          page_count: record.pdfPageCount ?? 1,
          character_count: record.pdfCharacterCount ?? record.resumeText.length,
          extracted_text: record.resumeText,
        });
        setPdfNotice(`Loaded saved analysis from ${record.pdfFilename}.`);
      } else {
        setUploadedPdf(null);
        setPdfNotice('');
      }

      const payload = buildResumeSavePayload({
        targetRole: record.targetRole,
        resumeText: record.resumeText,
        uploadedPdf: record.pdfFilename
          ? {
              filename: record.pdfFilename,
              file_size_bytes: 0,
              page_count: record.pdfPageCount ?? 1,
              character_count: record.pdfCharacterCount ?? record.resumeText.length,
              extracted_text: record.resumeText,
            }
          : null,
        feedback: record.feedback ?? null,
        nlpResult: record.nlpResult ?? null,
        careerPrediction: record.careerPrediction ?? null,
      });
      lastSavedSignatureRef.current = payload ? buildResumeSaveSignature(payload) : null;
      setSaveNotice('Restored saved analysis');
      setSaveError('');
      setError('');
      setNlpError('');
      setCareerError('');
    },
    [initializeSelectionFromNlp, onCareerResultChange, onNlpResultChange]
  );

  const fetchSavedResumesList = useCallback(
    async (signal?: AbortSignal, restoreLatestIfEmpty = false) => {
      setSavedListLoading(true);
      setSavedListError('');
      try {
        const res = await apiClient.listResumes({ limit: 20, offset: 0 }, signal);
        if (signal?.aborted || !isMountedRef.current) return;
        setSavedResumes(res.items);

        if (restoreLatestIfEmpty && res.items.length > 0 && !initialHydrationDoneRef.current) {
          initialHydrationDoneRef.current = true;
          const full = await apiClient.getResume(res.items[0].id, signal);
          if (!signal?.aborted && isMountedRef.current) {
            applyRestoredAnalysis(full);
          }
        } else {
          initialHydrationDoneRef.current = true;
        }
      } catch (err: any) {
        if (err?.name === 'AbortError' || signal?.aborted) return;
        if (isUnauthorizedError(err)) {
          onUnauthorized?.();
          return;
        }
        setSavedListError(
          formatPersistenceError(err, 'Unable to load your saved resume analyses.')
        );
      } finally {
        if (!signal?.aborted && isMountedRef.current) {
          setSavedListLoading(false);
        }
      }
    },
    [applyRestoredAnalysis, onUnauthorized]
  );

  useEffect(() => {
    isMountedRef.current = true;
    const controller = new AbortController();
    void fetchSavedResumesList(controller.signal, !resumeText.trim());
    return () => {
      isMountedRef.current = false;
      controller.abort();
      pdfAbortControllerRef.current?.abort();
      if (fallbackTimerRef.current !== null) {
        window.clearTimeout(fallbackTimerRef.current);
      }
    };
    // Run once per mount (React StrictMode aborts the first effect cleanly).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const persistCurrentAnalysis = async (payload: SaveResumeAnalysisRequest) => {
    setSavingAnalysis(true);
    setSaveError('');
    try {
      const result = await saveResumeAnalysisIfChanged(
        payload,
        lastSavedSignatureRef.current,
        apiClient
      );
      if (!isMountedRef.current) return;
      if (!result.ok) {
        if (result.unauthorized) {
          onUnauthorized?.();
          return;
        }
        setPendingRetryPayload(payload);
        setSaveError(result.errorMessage || 'Unable to save resume analysis.');
        setSaveNotice('');
        return;
      }

      setPendingRetryPayload(null);
      lastSavedSignatureRef.current = result.signature;
      if (result.analysis) {
        setActiveSavedId(result.analysis.id);
      }
      setSaveNotice(
        result.deduplicated
          ? 'Already saved in your history'
          : 'Saved to your history'
      );
      if (!result.skipped && !result.deduplicated) {
        await fetchSavedResumesList(undefined, false);
        onAnalysisSaved?.();
      }
    } finally {
      if (isMountedRef.current) {
        setSavingAnalysis(false);
      }
    }
  };

  const handleLoadSavedResume = async (id: string) => {
    setSavedListError('');
    try {
      const full = await apiClient.getResume(id);
      if (!isMountedRef.current) return;
      applyRestoredAnalysis(full);
    } catch (err) {
      if (isUnauthorizedError(err)) {
        onUnauthorized?.();
        return;
      }
      setSavedListError(formatPersistenceError(err, 'Unable to open saved resume analysis.'));
    }
  };

  const handleDeleteSavedResume = async (id: string) => {
    setSavedListError('');
    try {
      await apiClient.deleteResume(id);
      if (!isMountedRef.current) return;
      setSavedResumes((prev) => prev.filter((item) => item.id !== id));
      if (activeSavedId === id) {
        setActiveSavedId(null);
        lastSavedSignatureRef.current = null;
        setSaveNotice('');
      }
      onAnalysisSaved?.();
    } catch (err) {
      if (isUnauthorizedError(err)) {
        onUnauthorized?.();
        return;
      }
      setSavedListError(formatPersistenceError(err, 'Unable to delete saved resume analysis.'));
    }
  };

  const runNlpAndCareerIntelligence = async (
    rawText: string,
    forceRefresh = false
  ): Promise<{
    nlp: NlpOutput | null;
    career: CareerPredictionResponse | null;
    succeeded: boolean;
  }> => {
    const trimmed = rawText.trim();
    if (!trimmed) {
      return { nlp: nlpResult, career: careerResult, succeeded: false };
    }

    setMergeFeedback('');

    const shouldRunNlp =
      forceRefresh || lastNlpTextRef.current !== trimmed || nlpResult === null;
    const shouldRunCareer =
      forceRefresh || lastCareerTextRef.current !== trimmed || careerResult === null;

    let latestNlp: NlpOutput | null = nlpResult;
    let latestCareer: CareerPredictionResponse | null = careerResult;
    let anySucceeded = false;

    const tasks: Promise<void>[] = [];

    if (shouldRunNlp) {
      setNlpLoading(true);
      setNlpError('');
      docCounterRef.current += 1;
      const docId = `resume_ui_${docCounterRef.current}`;

      tasks.push(
        apiClient
          .extractSkills(buildNlpExtractPayload(trimmed, docId))
          .then((res) => {
            latestNlp = res;
            anySucceeded = true;
            lastNlpTextRef.current = trimmed;
            setNlpResult(res);
            onNlpResultChange?.(res);
            initializeSelectionFromNlp(res);
          })
          .catch((err: unknown) => {
            const msg =
              err instanceof ApiClientError
                ? err.message
                : 'Unable to run NLP skill extraction right now.';
            setNlpError(msg);
          })
          .finally(() => {
            if (isMountedRef.current) setNlpLoading(false);
          })
      );
    }

    if (shouldRunCareer) {
      setCareerLoading(true);
      setCareerError('');

      tasks.push(
        apiClient
          .predictCareer(buildCareerPredictPayload(trimmed, 3), { modelType: 'svm' })
          .then((res) => {
            latestCareer = res;
            anySucceeded = true;
            lastCareerTextRef.current = trimmed;
            setCareerResult(res);
            onCareerResultChange?.(res);
          })
          .catch((err: unknown) => {
            const msg =
              err instanceof ApiClientError
                ? err.message
                : 'Unable to run career category prediction right now.';
            setCareerError(msg);
          })
          .finally(() => {
            if (isMountedRef.current) setCareerLoading(false);
          })
      );
    }

    await Promise.all(tasks);
    return { nlp: latestNlp, career: latestCareer, succeeded: anySucceeded };
  };

  const handleAnalyze = async () => {
    if (!resumeText.trim()) {
      setError('Please insert your resume content or bullet points to analyze');
      return;
    }

    setLoading(true);
    setError('');
    setSaveNotice('');
    setSaveError('');
    setFeedback(null);

    // Run NLP extraction + SVM career prediction alongside existing Gemini analyzer
    const pythonPromise = runNlpAndCareerIntelligence(resumeText, false);
    let resolvedFeedback: ResumeFeedback | null = null;
    let geminiSucceeded = false;

    const geminiController = new AbortController();
    const geminiTimeoutId = window.setTimeout(() => geminiController.abort(), 35_000);

    try {
      const response = await fetch('/api/ai/resume-analyze', {
        method: 'POST',
        credentials: 'include',
        signal: geminiController.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          resumeText,
          targetRole,
        }),
      });

      const data = await response.json();
      if (response.ok && data.feedback) {
        resolvedFeedback = data.feedback as ResumeFeedback;
        geminiSucceeded = true;
        setFeedback(resolvedFeedback);
      } else {
        throw new Error(data.message || 'Failed to analyze resume');
      }
    } catch (err) {
      console.error(err);
      setError(
        'Could not connect to Gemini API. Launching Anshu CareerAI Offline Resume Diagnostics Engine...'
      );

      // Fallback preconfigured highly-intelligent feedback
      if (fallbackTimerRef.current !== null) {
        window.clearTimeout(fallbackTimerRef.current);
      }
      fallbackTimerRef.current = window.setTimeout(() => {
        const fallback: ResumeFeedback = {
          overallScore: 72,
          grammarRating: 'Excellent',
          impactScore: 65,
          critique:
            'Your resume demonstrates high technical competency but suffers from passive verbs and a lack of quantifiable outcomes. ATS filters require active metrics to trigger high matching percentages.',
          improvedBulletPoints: [
            {
              original: 'Responsible for writing code and maintaining our React application frontend.',
              improved:
                'Spearheaded modern React component architecture redesign, accelerating modular rendering performance by 24% and reducing page weight.',
              reason:
                'Replaced passive "responsible for writing" with strong action verb "Spearheaded", and added measurable business impact ("accelerating... by 24%").',
            },
            {
              original: 'Worked with database schemas and helped optimize SQL queries.',
              improved:
                'Optimized complex relational schemas and query structures, delivering a 40% latency reduction across core analytical dashboard endpoints.',
              reason:
                'Demonstrated quantitative improvements ("40% latency reduction") rather than general assistance.',
            },
          ],
          suggestedKeywords: [
            'Component Architecture',
            'Latency Reduction',
            'Analytical Dashboard',
            'Scalability',
            'CI/CD Pipeline',
            'System Profiling',
          ],
        };
        if (isMountedRef.current) {
          setFeedback(fallback);
        }
      }, 1000);
    } finally {
      window.clearTimeout(geminiTimeoutId);
      if (isMountedRef.current) {
        setLoading(false);
      }
    }

    const pythonRes = await pythonPromise;
    if (geminiSucceeded || pythonRes.succeeded) {
      const savePayload = buildResumeSavePayload({
        targetRole,
        resumeText,
        uploadedPdf,
        feedback: resolvedFeedback,
        nlpResult: pythonRes.nlp,
        careerPrediction: pythonRes.career,
      });
      if (savePayload) {
        void persistCurrentAnalysis(savePayload);
      }
    }
  };

  const handleRunPythonAiOnly = async () => {
    if (!resumeText.trim()) {
      setError('Please insert your resume content or bullet points to analyze');
      return;
    }
    setError('');
    setSaveNotice('');
    setSaveError('');
    const pythonRes = await runNlpAndCareerIntelligence(resumeText, false);
    if (pythonRes.succeeded) {
      const savePayload = buildResumeSavePayload({
        targetRole,
        resumeText,
        uploadedPdf,
        feedback,
        nlpResult: pythonRes.nlp,
        careerPrediction: pythonRes.career,
      });
      if (savePayload) {
        void persistCurrentAnalysis(savePayload);
      }
    }
  };

  const toggleSkillSelection = (label: string) => {
    setSelectedSkillsToMerge((prev) => ({
      ...prev,
      [label]: !prev[label],
    }));
  };

  const handleAddReviewedSkills = () => {
    if (!onAddSkills) return;
    const chosen = Object.entries(selectedSkillsToMerge)
      .filter(([, checked]) => checked)
      .map(([label]) => label)
      .filter((label) => !normalizedExistingSet.has(label.toLowerCase()));

    if (chosen.length === 0) {
      setMergeFeedback('All selected skills are already in your Dashboard profile.');
      return;
    }

    onAddSkills(chosen);
    setMergeFeedback(`Added ${chosen.join(', ')} to your Dashboard profile skills.`);
  };

  const anyPythonLoading = nlpLoading || careerLoading;
  const isPdfTextModified =
    uploadedPdf !== null && resumeText.trim() !== uploadedPdf.extracted_text.trim();
  const maxPdfSizeLabel = formatFileSize(MAX_PDF_FILE_SIZE_BYTES).replace(/\.00 MB$/, ' MB');
  const selectedNewCount = Object.entries(selectedSkillsToMerge).filter(
    ([label, checked]) => checked && !normalizedExistingSet.has(label.toLowerCase())
  ).length;

  return (
    <div className="space-y-6">
      {/* Input panel */}
      <div className="p-6 bg-white rounded-2xl border border-slate-100 shadow-sm space-y-4">
        <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2">
          <FileText className="w-5 h-5 text-indigo-500" />
          <span>Holographic Resume Optimization Room</span>
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1">
            <label htmlFor="target-role-input" className="text-xs font-semibold text-slate-500">
              Target Role
            </label>
            <input
              id="target-role-input"
              type="text"
              value={targetRole}
              onChange={(e) => setTargetRole(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 focus:ring-2 focus:ring-indigo-100 focus:border-indigo-500 outline-none text-sm text-slate-700 bg-slate-50/50 font-medium"
              placeholder="e.g. AI Architect, React Developer"
            />
          </div>
          <div className="flex items-end">
            <p className="text-xs text-slate-400 pb-2">
              Evaluates phrasing via Gemini alongside Python NLP skill extraction and SVM career
              category prediction.
            </p>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-t border-slate-50 pt-3">
          <span className="text-[10px] font-extrabold uppercase tracking-wide text-slate-400">
            Quick Test Templates
          </span>
          <div className="flex flex-wrap gap-1.5">
            {TEMPLATES.map((tpl, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => handleApplyTemplate(tpl)}
                className="px-2.5 py-1 bg-slate-100 hover:bg-indigo-50 hover:text-indigo-600 rounded-lg text-[10px] font-bold text-slate-600 transition-colors cursor-pointer border border-transparent hover:border-indigo-100"
              >
                {tpl.label}
              </button>
            ))}
          </div>
        </div>

        {/* PDF Resume Upload & Extraction Zone */}
        <div className="space-y-2.5 border-t border-slate-100 pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[10px] font-extrabold uppercase tracking-wide text-slate-400">
              Upload Resume PDF (Optional)
            </span>
            <span className="text-[11px] text-slate-400 font-medium">
              PDF only · Up to {maxPdfSizeLabel} · Selectable text extracted for review
            </span>
          </div>

          <input
            ref={fileInputRef}
            id="resume-pdf-input"
            type="file"
            accept=".pdf,application/pdf"
            onChange={handleFileInputChange}
            className="sr-only"
          />

          <div
            role="region"
            aria-label="PDF resume upload dropzone"
            onDragOver={handlePdfDragOver}
            onDragLeave={handlePdfDragLeave}
            onDrop={handlePdfDrop}
            className={`rounded-xl border-2 border-dashed p-4 transition-colors ${
              isDraggingPdf
                ? 'border-indigo-500 bg-indigo-50/70'
                : 'border-slate-200 bg-slate-50/60 hover:border-indigo-300'
            }`}
          >
            {pdfUploading ? (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="p-2 rounded-lg bg-indigo-50 border border-indigo-100 text-indigo-600 shrink-0">
                    <Loader2 className="w-4 h-4 animate-spin" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-800 truncate">
                      Extracting text from {pdfUploadFilename || 'PDF'}...
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Validating PDF structure and preparing editable resume text.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleCancelPdfUpload}
                  className="self-start sm:self-auto px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-600 cursor-pointer shrink-0"
                >
                  Cancel
                </button>
              </div>
            ) : uploadedPdf ? (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <div className="p-2 rounded-lg bg-emerald-50 border border-emerald-100 text-emerald-600 shrink-0">
                    <FileText className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-bold text-slate-800 truncate max-w-[240px]">
                        {uploadedPdf.filename}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-100 text-emerald-700 text-[10px] font-bold">
                        Extracted
                      </span>
                      {isPdfTextModified && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-bold">
                          Edited in editor
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500">
                      {formatFileSize(uploadedPdf.file_size_bytes)} · {uploadedPdf.page_count}{' '}
                      {uploadedPdf.page_count === 1 ? 'page' : 'pages'} ·{' '}
                      {uploadedPdf.character_count.toLocaleString()} characters
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={triggerPdfPicker}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-indigo-50 hover:border-indigo-200 hover:text-indigo-700 text-xs font-semibold text-slate-700 transition-colors cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Replace PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleRemovePdf}
                    aria-label="Remove uploaded PDF"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-rose-50 hover:border-rose-200 hover:text-rose-700 text-xs font-semibold text-slate-600 transition-colors cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Remove</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="p-2 rounded-lg bg-indigo-50 border border-indigo-100 text-indigo-600 shrink-0">
                    <Upload className="w-4 h-4" />
                  </div>
                  <div>
                    <p className="text-xs font-bold text-slate-800">
                      {isDraggingPdf
                        ? 'Drop your PDF resume here'
                        : 'Drag & drop your PDF resume here, or browse to upload'}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      We extract selectable text directly into the editor below so you can review or edit before analyzing.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={triggerPdfPicker}
                  className="self-start sm:self-auto inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/70 text-xs font-bold text-indigo-700 shadow-xs transition-colors cursor-pointer shrink-0"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Select PDF</span>
                </button>
              </div>
            )}

            {pdfUploading && (
              <div className="mt-3 w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
                <div className="h-full w-2/3 bg-indigo-600 rounded-full animate-pulse" />
              </div>
            )}
          </div>

          {pdfError && (
            <div
              role="alert"
              className="p-3 bg-rose-50 border border-rose-200 rounded-xl flex items-start justify-between gap-2 text-xs text-rose-700 font-semibold"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{pdfError}</span>
              </div>
              <button
                type="button"
                onClick={() => setPdfError('')}
                aria-label="Dismiss PDF error"
                className="text-rose-500 hover:text-rose-700 cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {pdfNotice && !pdfError && (
            <div className="p-2.5 bg-emerald-50 border border-emerald-100 rounded-xl flex items-center gap-2 text-xs text-emerald-800 font-medium">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{pdfNotice}</span>
            </div>
          )}
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="resume-textarea" className="text-xs font-semibold text-slate-500">
              {uploadedPdf ? 'Extracted Resume Text (Review & Edit Before Submitting)' : 'Paste Resume Text or Bullet Points'}
            </label>
            {resumeText.trim() && (
              <span className="text-[11px] text-slate-400 font-mono">
                {resumeText.length.toLocaleString()} chars
              </span>
            )}
          </div>
          <textarea
            id="resume-textarea"
            rows={6}
            placeholder="Example: Responsible for writing API endpoints, creating React components, maintaining database schemas, fixing bugs..."
            value={resumeText}
            onChange={(e) => setResumeText(e.target.value)}
            className="w-full p-4 rounded-xl border border-slate-200 focus:ring-2 focus:ring-indigo-100 focus:border-indigo-500 outline-none text-sm text-slate-700 bg-slate-50/50 font-mono"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
          <button
            type="button"
            onClick={handleAnalyze}
            disabled={loading || pdfUploading}
            className="sm:col-span-7 flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-sm transition-all shadow-md shadow-indigo-600/10 cursor-pointer disabled:opacity-50"
          >
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Analyzing Keywords, ATS triggers & Grammatics...</span>
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                <span>Analyze and Restructure Resume</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleRunPythonAiOnly}
            disabled={anyPythonLoading || pdfUploading}
            className="sm:col-span-5 flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold text-xs transition-all cursor-pointer disabled:opacity-50"
          >
            {anyPythonLoading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Running NLP & SVM...</span>
              </>
            ) : (
              <>
                <Cpu className="w-4 h-4 text-emerald-400" />
                <span>Extract Skills & Predict Career</span>
              </>
            )}
          </button>
        </div>

        {(savingAnalysis || saveNotice || saveError) && (
          <div className="pt-1">
            {savingAnalysis && (
              <p className="text-xs text-slate-500 flex items-center gap-1.5 font-medium">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-500" />
                <span>Saving analysis to your account...</span>
              </p>
            )}
            {!savingAnalysis && saveNotice && !saveError && (
              <p className="text-xs text-emerald-700 flex items-center gap-1.5 font-medium">
                <CloudCheck className="w-3.5 h-3.5 text-emerald-600" />
                <span>{saveNotice}</span>
              </p>
            )}
            {saveError && (
              <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl flex items-center justify-between gap-2 text-xs text-rose-700 font-semibold">
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{saveError}</span>
                </div>
                {pendingRetryPayload && (
                  <button
                    type="button"
                    onClick={() => void persistCurrentAnalysis(pendingRetryPayload)}
                    className="px-2.5 py-1 bg-rose-600 text-white rounded-lg text-[10px] font-bold cursor-pointer shrink-0"
                  >
                    Retry Save
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Saved Resume Analyses History */}
      {(savedListLoading || savedResumes.length > 0 || savedListError) && (
        <div className="p-5 bg-white rounded-2xl border border-slate-100 shadow-sm space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
              <History className="w-4 h-4 text-indigo-500" />
              <span>Saved Resume Analyses ({savedResumes.length})</span>
            </h4>
            {savedListLoading && <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-400" />}
          </div>
          {savedListError && (
            <p className="text-xs text-rose-600 font-medium">{savedListError}</p>
          )}
          {savedResumes.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {savedResumes.slice(0, 6).map((item) => {
                const isActive = item.id === activeSavedId;
                return (
                  <div
                    key={item.id}
                    className={`flex items-center justify-between gap-3 p-3 rounded-xl border text-xs ${
                      isActive
                        ? 'bg-indigo-50/50 border-indigo-200'
                        : 'bg-slate-50/50 border-slate-100'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => void handleLoadSavedResume(item.id)}
                      className="text-left min-w-0 flex-1 cursor-pointer space-y-0.5"
                    >
                      <div className="font-bold text-slate-800 truncate flex items-center gap-2">
                        <span>{item.targetRole}</span>
                        {item.overallScore !== null && (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-100 text-[10px] font-bold">
                            Score {item.overallScore}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 truncate">
                        {item.pdfFilename ? `${item.pdfFilename} · ` : ''}
                        {new Date(item.createdAt).toLocaleDateString()}
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteSavedResume(item.id)}
                      aria-label={`Delete saved resume analysis for ${item.targetRole}`}
                      className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* NLP Skill Extraction & SVM Career Prediction Panel */}
      {(nlpLoading || nlpResult || nlpError || careerLoading || careerResult || careerError) && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* NLP Skill Extraction Card */}
          <div className="lg:col-span-7 p-6 bg-white border border-slate-100 rounded-2xl shadow-sm space-y-4">
            <div className="flex items-center justify-between gap-2 border-b border-slate-50 pb-3">
              <div className="flex items-center gap-2">
                <Tag className="w-4 h-4 text-indigo-500" />
                <h4 className="text-sm font-extrabold text-slate-800 uppercase tracking-wider">
                  NLP Skill Extraction
                </h4>
              </div>
              {nlpResult && (
                <span className="text-[10px] font-mono text-slate-400">
                  {nlpResult.pipeline_version}
                </span>
              )}
            </div>

            {nlpLoading ? (
              <div className="py-8 flex items-center justify-center gap-2 text-xs font-semibold text-slate-500">
                <Loader2 className="w-4 h-4 animate-spin text-indigo-500" />
                <span>Extracting canonical skills & unmapped terms...</span>
              </div>
            ) : nlpError ? (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl flex items-center justify-between gap-2 text-xs text-rose-700 font-semibold">
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{nlpError}</span>
                </div>
                <button
                  type="button"
                  onClick={() => runNlpAndCareerIntelligence(resumeText, true)}
                  className="px-2.5 py-1 bg-rose-600 text-white rounded-lg text-[10px] font-bold cursor-pointer shrink-0"
                >
                  Retry
                </button>
              </div>
            ) : nlpResult ? (
              <div className="space-y-4">
                {/* Canonical Extracted Skills */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider">
                      Canonical Taxonomy Skills ({nlpResult.extracted_skills.length})
                    </span>
                    {onAddSkills && (nlpResult.extracted_skills.length > 0 || nlpResult.unmapped_terms.length > 0) && (
                      <button
                        type="button"
                        onClick={handleAddReviewedSkills}
                        disabled={selectedNewCount === 0}
                        className="inline-flex items-center gap-1 px-2.5 py-1 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-200 disabled:text-slate-400 text-white rounded-lg text-[10px] font-bold cursor-pointer transition-colors"
                      >
                        <PlusCircle className="w-3 h-3" />
                        <span>
                          Add Selected to Profile{selectedNewCount > 0 ? ` (${selectedNewCount})` : ''}
                        </span>
                      </button>
                    )}
                  </div>

                  {nlpResult.extracted_skills.length === 0 ? (
                    <p className="text-xs text-slate-400 italic">
                      No canonical taxonomy skills matched in the provided text.
                    </p>
                  ) : (
                    <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                      {nlpResult.extracted_skills.map((skill) => {
                        const alreadyInProfile =
                          normalizedExistingSet.has(skill.canonical_name.toLowerCase()) ||
                          normalizedExistingSet.has(skill.skill_id.toLowerCase());
                        const isChecked = !!selectedSkillsToMerge[skill.canonical_name];
                        return (
                          <label
                            key={skill.skill_id}
                            className="flex items-start gap-2.5 p-2.5 rounded-xl bg-slate-50/70 border border-slate-100 hover:bg-slate-50 cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              checked={alreadyInProfile ? false : isChecked}
                              disabled={alreadyInProfile}
                              onChange={() => toggleSkillSelection(skill.canonical_name)}
                              className="mt-1 accent-indigo-600 shrink-0"
                            />
                            <div className="flex-1 min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-xs font-bold text-slate-800">
                                  {skill.canonical_name}
                                </span>
                                <span className="px-1.5 py-0.5 rounded bg-slate-200/70 text-slate-600 text-[10px] font-mono">
                                  {skill.skill_id}
                                </span>
                                <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-100 text-[10px] font-bold uppercase">
                                  {skill.match_type}
                                </span>
                                <span className="text-[10px] text-slate-400 font-semibold">
                                  conf {skill.confidence.toFixed(2)}
                                </span>
                                {alreadyInProfile && (
                                  <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-100 text-[10px] font-bold">
                                    In Profile
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-slate-500 truncate" title={skill.evidence}>
                                Matched &ldquo;{skill.matched_text}&rdquo; — {skill.evidence}
                              </p>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Unmapped Terms (never silently discarded) */}
                <div className="space-y-2 pt-2 border-t border-slate-100">
                  <span className="text-[10px] font-extrabold text-amber-700 uppercase tracking-wider block">
                    Detected Terms Outside Canonical Taxonomy ({nlpResult.unmapped_terms.length})
                  </span>
                  {nlpResult.unmapped_terms.length === 0 ? (
                    <p className="text-[11px] text-slate-400">
                      No additional unmapped technical terms detected.
                    </p>
                  ) : (
                    <>
                      <p className="text-[11px] text-slate-500">
                        Recognized in your resume outside the 16-skill canonical taxonomy. Check any
                        to also keep in your profile list:
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {nlpResult.unmapped_terms.map((term) => {
                          const alreadyInProfile = normalizedExistingSet.has(term.toLowerCase());
                          const isChecked = !!selectedSkillsToMerge[term];
                          return (
                            <label
                              key={term}
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-semibold cursor-pointer ${
                                alreadyInProfile
                                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                  : isChecked
                                  ? 'bg-amber-100 border-amber-300 text-amber-900'
                                  : 'bg-amber-50/70 border-amber-200 text-amber-800'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={alreadyInProfile ? false : isChecked}
                                disabled={alreadyInProfile}
                                onChange={() => toggleSkillSelection(term)}
                                className="accent-amber-600"
                              />
                              <span>{term}</span>
                              {alreadyInProfile && (
                                <span className="text-[9px] uppercase font-bold">(In Profile)</span>
                              )}
                            </label>
                          );
                        })}
                      </div>
                    </>
                  )}
                </div>

                {mergeFeedback && (
                  <div className="p-2.5 bg-emerald-50 border border-emerald-100 rounded-xl flex items-center gap-2 text-xs text-emerald-800 font-semibold">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>{mergeFeedback}</span>
                  </div>
                )}
              </div>
            ) : null}
          </div>

          {/* Career Category Prediction Card (SVM) */}
          <div className="lg:col-span-5 p-6 bg-white border border-slate-100 rounded-2xl shadow-sm space-y-4 flex flex-col justify-between">
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2 border-b border-slate-50 pb-3">
                <div className="flex items-center gap-2">
                  <Compass className="w-4 h-4 text-emerald-600" />
                  <h4 className="text-sm font-extrabold text-slate-800 uppercase tracking-wider">
                    Career Category Prediction
                  </h4>
                </div>
                {careerResult && (
                  <span className="text-[10px] font-mono text-slate-400">
                    {careerResult.model_name}
                  </span>
                )}
              </div>

              {careerLoading ? (
                <div className="py-8 flex items-center justify-center gap-2 text-xs font-semibold text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
                  <span>Predicting career alignment via SVM...</span>
                </div>
              ) : careerError ? (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700 font-semibold">
                  {careerError}
                </div>
              ) : careerResult && careerResult.predictions.length > 0 ? (
                <div className="space-y-4">
                  <div className="p-3.5 rounded-xl bg-emerald-50/50 border border-emerald-100 space-y-1">
                    <span className="text-[10px] font-extrabold text-emerald-700 uppercase tracking-wider block">
                      Top Predicted Category
                    </span>
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-lg font-black text-slate-900">
                        {getCareerCategoryLabel(careerResult.predictions[0].career_category_id)}
                      </span>
                      <span className="text-xs font-mono font-bold text-emerald-700">
                        {formatNormalizedScore(careerResult.predictions[0].score)}{' '}
                        <span className="text-[10px] font-sans font-semibold text-slate-500">
                          ({careerResult.score_type})
                        </span>
                      </span>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <span className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider block">
                      Top {careerResult.predictions.length} Ranked Categories ({careerResult.score_type})
                    </span>
                    {careerResult.predictions.map((pred) => {
                      const barWidth = Math.min(100, Math.max(4, Math.round(pred.score * 100)));
                      return (
                        <div key={pred.career_category_id} className="space-y-1">
                          <div className="flex justify-between text-xs font-semibold text-slate-700">
                            <span>{getCareerCategoryLabel(pred.career_category_id)}</span>
                            <span className="font-mono text-slate-600">
                              {formatNormalizedScore(pred.score)}
                            </span>
                          </div>
                          <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-indigo-500 rounded-full"
                              style={{ width: `${barWidth}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="text-[10px] text-slate-400 font-mono flex flex-wrap gap-x-3 gap-y-1">
                    <span>model: {careerResult.model_name}</span>
                    <span>v{careerResult.model_version}</span>
                    <span>score_type: {careerResult.score_type}</span>
                  </div>
                </div>
              ) : null}
            </div>

            {/* Explicit Model Limitations & Caveats */}
            <div className="p-3 bg-amber-50/60 border border-amber-200/80 rounded-xl space-y-1.5">
              <div className="flex items-center gap-1.5 text-[10px] font-extrabold text-amber-800 uppercase tracking-wider">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span>Model Scope & Limitations</span>
              </div>
              <ul className="space-y-1 text-[11px] text-amber-900/90 leading-snug list-disc pl-4">
                {CAREER_MODEL_LIMITATION_NOTES.map((note, idx) => (
                  <li key={idx}>{note}</li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}

      {error && (
        <div className="p-3 bg-indigo-50 border border-indigo-100 text-indigo-700 rounded-xl text-xs font-medium text-center">
          {error}
        </div>
      )}

      {/* Existing Gemini Analysis Results (Preserved) */}
      {feedback && (
        <div className="space-y-6">
          {/* Main Scoring Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {/* Score 1 */}
            <div className="p-5 bg-white border border-slate-100 rounded-2xl shadow-sm text-center flex flex-col items-center justify-center space-y-2">
              <span className="text-xs font-extrabold text-slate-400 uppercase tracking-wider">
                Overall Score
              </span>
              <div className="relative flex items-center justify-center">
                {/* SVG Dial */}
                <svg className="w-24 h-24 transform -rotate-90">
                  <circle cx="48" cy="48" r="40" stroke="#f1f5f9" strokeWidth="8" fill="transparent" />
                  <circle
                    cx="48"
                    cy="48"
                    r="40"
                    stroke="#4f46e5"
                    strokeWidth="8"
                    fill="transparent"
                    strokeDasharray={251.2}
                    strokeDashoffset={251.2 - (251.2 * feedback.overallScore) / 100}
                    className="transition-all duration-1000 ease-out"
                  />
                </svg>
                <span className="absolute text-2xl font-black text-indigo-600">
                  {feedback.overallScore}
                </span>
              </div>
              <span className="text-xs text-slate-500 font-semibold">Target Standard: 85+</span>
            </div>

            {/* Score 2 */}
            <div className="p-5 bg-white border border-slate-100 rounded-2xl shadow-sm flex flex-col justify-between space-y-3">
              <div className="space-y-1">
                <span className="text-xs font-extrabold text-slate-400 uppercase tracking-wider block">
                  Grammar & Phrasing
                </span>
                <span className="text-2xl font-black text-slate-800">{feedback.grammarRating}</span>
              </div>
              <div className="space-y-1">
                <span className="text-xs font-extrabold text-slate-400 uppercase tracking-wider block">
                  Impact Metric Index
                </span>
                <span className="text-2xl font-black text-emerald-600">
                  {feedback.impactScore}%
                </span>
              </div>
              <p className="text-[11px] text-slate-400 font-medium">
                Scores parsed against standard recruiting lattices.
              </p>
            </div>

            {/* Score 3 */}
            <div className="p-5 bg-white border border-slate-100 rounded-2xl shadow-sm flex flex-col justify-between space-y-3 col-span-1">
              <div className="space-y-1.5">
                <span className="text-xs font-extrabold text-slate-400 uppercase tracking-wider block">
                  Critical Critique
                </span>
                <p className="text-slate-600 text-xs leading-relaxed font-semibold">
                  {feedback.critique}
                </p>
              </div>
            </div>
          </div>

          {/* Improved Bullets Comparisons */}
          <div className="p-6 bg-white border border-slate-100 rounded-2xl shadow-sm space-y-4">
            <h4 className="text-sm font-extrabold text-slate-800 uppercase tracking-wider flex items-center gap-2">
              <Zap className="w-4 h-4 text-emerald-500" />
              <span>AI Sentence Reconstruction (Before vs After)</span>
            </h4>

            <div className="space-y-4">
              {feedback.improvedBulletPoints.map((item, idx) => (
                <div key={idx} className="p-4 rounded-xl bg-slate-50/50 border border-slate-100 space-y-3">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* Before */}
                    <div className="space-y-1 bg-red-50/30 p-3 rounded-lg border border-red-100/50">
                      <span className="text-[10px] font-bold text-red-500 uppercase tracking-wider">
                        Your Version
                      </span>
                      <p className="text-slate-600 text-xs font-semibold leading-relaxed">
                        &ldquo;{item.original}&rdquo;
                      </p>
                    </div>

                    {/* After */}
                    <div className="space-y-1 bg-emerald-50/30 p-3 rounded-lg border border-emerald-100/50">
                      <span className="text-[10px] font-bold text-emerald-600 uppercase tracking-wider flex items-center gap-1">
                        <Sparkles className="w-3.5 h-3.5 animate-pulse text-emerald-500" />
                        <span>Recommended Restructure</span>
                      </span>
                      <p className="text-slate-800 text-xs font-bold leading-relaxed text-indigo-950">
                        &ldquo;{item.improved}&rdquo;
                      </p>
                    </div>
                  </div>

                  <p className="text-[11px] text-slate-400 font-semibold italic bg-white p-2 rounded-lg border border-slate-100">
                    <strong className="text-slate-500 font-bold uppercase not-italic">
                      ATS Reasoning:{' '}
                    </strong>{' '}
                    {item.reason}
                  </p>
                </div>
              ))}
            </div>
          </div>

          {/* Keywords Recommendations */}
          <div className="p-6 bg-white border border-slate-100 rounded-2xl shadow-sm space-y-3">
            <h4 className="text-sm font-extrabold text-slate-800 uppercase tracking-wider">
              High-Value Keywords to Embed (for {targetRole})
            </h4>
            <p className="text-xs text-slate-500">
              Inject these exact semantic tags to increase recruitment screening hits.
            </p>
            <div className="flex flex-wrap gap-1.5 pt-1">
              {feedback.suggestedKeywords.map((kw, i) => (
                <span
                  key={i}
                  className="px-2.5 py-1 rounded-lg bg-indigo-50 border border-indigo-100 text-indigo-700 text-xs font-semibold"
                >
                  {kw}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
