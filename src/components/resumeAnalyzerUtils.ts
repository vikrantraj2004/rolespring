import type {
  CareerCategoryId,
  CareerPredictionRequest,
  NlpInput,
} from '../types.ts';
import { formatCategoryName } from './jobExplorerUtils.ts';

export const CAREER_MODEL_LIMITATION_NOTES: string[] = [
  'Scores are uncalibrated normalized_score outputs for relative ranking — not calibrated probabilities or guaranteed career recommendations.',
  'UX/UI Designer (ux_ui_designer) has 0 training records in the dataset and cannot be predicted by this model.',
  'Consultant (consultant) has only 5 training records, and the underlying dataset has class imbalance across categories.',
];

export function buildNlpExtractPayload(
  resumeText: string,
  documentId = 'resume_session_1'
): NlpInput {
  const cleanDocId = documentId.trim() || 'resume_session_1';
  return {
    document_id: cleanDocId,
    document_type: 'resume',
    language: 'en',
    text: resumeText.trim(),
  };
}

export function buildCareerPredictPayload(
  resumeText: string,
  topK = 3
): CareerPredictionRequest {
  const clampedTopK = Math.min(7, Math.max(1, Math.trunc(topK)));
  return {
    text: resumeText.trim(),
    language: 'en',
    top_k: clampedTopK,
  };
}

export function formatNormalizedScore(score: number): string {
  if (!Number.isFinite(score)) return '0.000';
  return score.toFixed(3);
}

export function getCareerCategoryLabel(categoryId: CareerCategoryId | string): string {
  return formatCategoryName(categoryId);
}

export const MAX_PDF_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function validatePdfFile(
  file: { name: string; type?: string; size: number } | null | undefined,
  maxBytes: number = MAX_PDF_FILE_SIZE_BYTES
): string | null {
  if (!file) {
    return 'Please select a PDF file to upload.';
  }

  const trimmedName = file.name.trim();
  const hasPdfExtension = /\.pdf$/i.test(trimmedName);
  const mime = (file.type ?? '').trim().toLowerCase();
  const allowedMime =
    mime === '' ||
    mime === 'application/pdf' ||
    mime === 'application/x-pdf' ||
    mime === 'application/octet-stream';

  if (!hasPdfExtension || !allowedMime) {
    return 'Only PDF (.pdf) files are supported.';
  }

  if (!Number.isFinite(file.size) || file.size <= 0) {
    return 'Selected PDF file is empty.';
  }

  if (file.size > maxBytes) {
    return `PDF file exceeds the ${formatFileSize(maxBytes).replace(/\.00 MB$/, ' MB')} upload limit.`;
  }

  return null;
}

/**
 * Merges newly reviewed skills into existing candidate skills without overwriting
 * or altering manually entered skills and without case-insensitive duplicates.
 */
export function mergeCandidateSkills(
  existingSkills: string[],
  incomingSkills: string[]
): { merged: string[]; added: string[] } {
  const merged = [...existingSkills];
  const seen = new Set(existingSkills.map((s) => s.trim().toLowerCase()).filter(Boolean));
  const added: string[] = [];

  for (const raw of incomingSkills) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(trimmed);
      added.push(trimmed);
    }
  }

  return { merged, added };
}
