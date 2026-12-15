import { useEffect, useState } from 'react';
import Dexie, { type Table } from 'dexie';
import type { Exam, ExamAttempt } from '../types/exam';
import { getMediaBlob } from '../utils/mediaStore';

class StudyFeyExamsDatabase extends Dexie {
  exams!: Table<Exam, string>;
  attempts!: Table<ExamAttempt, string>;

  constructor() {
    super('StudyFeyExamsDB');
    this.version(1).stores({
      exams: 'id, title, subject, createdAt, updatedAt',
      attempts: 'id, examId, status, mode, startedAt, updatedAt, submittedAt',
    });
    this.version(2).stores({
      exams: 'id, folderId, title, subject, createdAt, updatedAt',
      attempts: 'id, examId, status, mode, startedAt, updatedAt, submittedAt',
    });
  }
}

export const examsDb = new StudyFeyExamsDatabase();

export async function listExams(): Promise<Exam[]> {
  try {
    return await examsDb.exams.orderBy('updatedAt').reverse().toArray();
  } catch {
    return [];
  }
}

export async function getExam(examId: string): Promise<Exam | undefined> {
  if (!examId) return undefined;
  return examsDb.exams.get(examId);
}

export async function saveExam(exam: Exam): Promise<Exam> {
  const stamped: Exam = {
    ...exam,
    updatedAt: Date.now(),
    createdAt: exam.createdAt || Date.now(),
  };
  await examsDb.exams.put(stamped);
  return stamped;
}

export async function updateExamFolder(
  examId: string,
  folderId: string | null
): Promise<void> {
  if (!examId) return;
  const existing = await examsDb.exams.get(examId);
  if (!existing) return;
  await examsDb.exams.put({
    ...existing,
    folderId,
    updatedAt: Date.now(),
  });
}

export async function deleteExam(examId: string): Promise<void> {
  if (!examId) return;
  await examsDb.transaction('rw', [examsDb.exams, examsDb.attempts], async () => {
    await examsDb.exams.delete(examId);
    await examsDb.attempts.where('examId').equals(examId).delete();
  });
}

export async function listAttempts(examId?: string): Promise<ExamAttempt[]> {
  try {
    if (examId) {
      const items = await examsDb.attempts.where('examId').equals(examId).toArray();
      return items.sort((a, b) => b.updatedAt - a.updatedAt);
    }
    return await examsDb.attempts.orderBy('updatedAt').reverse().toArray();
  } catch {
    return [];
  }
}

export async function getAttempt(attemptId: string): Promise<ExamAttempt | undefined> {
  if (!attemptId) return undefined;
  return examsDb.attempts.get(attemptId);
}

export async function getInProgressAttemptForExam(
  examId: string
): Promise<ExamAttempt | undefined> {
  if (!examId) return undefined;
  const rows = await examsDb.attempts
    .where('examId')
    .equals(examId)
    .filter((a) => a.status === 'in_progress')
    .toArray();
  if (rows.length === 0) return undefined;
  return rows.sort((a, b) => b.updatedAt - a.updatedAt)[0];
}

export async function saveAttempt(attempt: ExamAttempt): Promise<ExamAttempt> {
  const stamped: ExamAttempt = {
    ...attempt,
    updatedAt: Date.now(),
  };
  await examsDb.attempts.put(stamped);
  return stamped;
}

export async function deleteAttempt(attemptId: string): Promise<void> {
  if (!attemptId) return;
  await examsDb.attempts.delete(attemptId);
}

export async function listAllExamsRaw(): Promise<Exam[]> {
  try {
    return await examsDb.exams.toArray();
  } catch {
    return [];
  }
}

export async function listAllAttemptsRaw(): Promise<ExamAttempt[]> {
  try {
    return await examsDb.attempts.toArray();
  } catch {
    return [];
  }
}

export async function bulkPutExams(exams: Exam[], clearFirst = false): Promise<void> {
  await examsDb.transaction('rw', examsDb.exams, async () => {
    if (clearFirst) {
      await examsDb.exams.clear();
    }
    if (exams.length > 0) {
      await examsDb.exams.bulkPut(exams);
    }
  });
}

export async function bulkPutAttempts(attempts: ExamAttempt[], clearFirst = false): Promise<void> {
  await examsDb.transaction('rw', examsDb.attempts, async () => {
    if (clearFirst) {
      await examsDb.attempts.clear();
    }
    if (attempts.length > 0) {
      await examsDb.attempts.bulkPut(attempts);
    }
  });
}

export async function clearExamsStore(): Promise<void> {
  await examsDb.transaction('rw', [examsDb.exams, examsDb.attempts], async () => {
    await examsDb.exams.clear();
    await examsDb.attempts.clear();
  });
}

/**
 * Memory-safe hook that resolves a `mediaStore` (or `flashcardMediaDb`) Blob ID into an
 * Object URL and GUARANTEES `URL.revokeObjectURL(...)` on unmount or ID change.
 */
export function useMediaBlobUrl(mediaId?: string | null): {
  url: string | null;
  loading: boolean;
  error: boolean;
} {
  const [url, setUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(Boolean(mediaId));
  const [error, setError] = useState<boolean>(false);

  useEffect(() => {
    if (!mediaId) {
      setUrl(null);
      setLoading(false);
      setError(false);
      return;
    }

    let cancelled = false;
    let objectUrl: string | null = null;
    setLoading(true);
    setError(false);

    void (async () => {
      try {
        const rec = await getMediaBlob(mediaId);
        if (cancelled) return;
        if (!rec?.blob || rec.blob.size === 0) {
          setUrl(null);
          setError(true);
          setLoading(false);
          return;
        }
        objectUrl = URL.createObjectURL(rec.blob);
        setUrl(objectUrl);
        setError(false);
        setLoading(false);
      } catch {
        if (!cancelled) {
          setUrl(null);
          setError(true);
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
        objectUrl = null;
      }
    };
  }, [mediaId]);

  return { url, loading, error };
}
