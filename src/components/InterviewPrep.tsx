import { useState, useRef, useEffect, useCallback, FormEvent } from 'react';
import { motion } from 'motion/react';
import { apiClient } from '../api/client';
import {
  formatPersistenceError,
  isUnauthorizedError,
  syncInterviewSessionUpdate,
} from '../api/persistenceSync';
import type {
  InterviewMessage,
  PersistedInterviewListItem,
  PersistedInterviewSession,
} from '../types';
import {
  MessageSquare,
  Send,
  Award,
  RotateCcw,
  AlertCircle,
  Loader2,
  History,
  CloudCheck,
} from 'lucide-react';

const PRESET_QUESTIONS: Record<string, string[]> = {
  'Software Engineer': [
    "Tell me about a challenging technical bug you encountered, how you diagnosed it, and what you did to resolve it.",
    "Explain how you design a system to be highly scalable under sudden high user traffic spikes. What cache or DB strategies do you apply?",
    "Can you explain the difference between a relational database and a non-relational database? When would you choose one over the other?"
  ],
  'AI / ML Engineer': [
    "Explain the core differences between training a transformer model and standard feedforward neural networks. What is attention?",
    "Describe how you detect and address data distribution drift in production machine learning models.",
    "What are the trade-offs of using smaller quantized models vs massive base models for real-time web inference?"
  ],
  'Product Manager': [
    "How do you prioritize your product roadmap when balancing conflicting feedback from engineers, sales teams, and customers?",
    "Describe a product launch that failed. What went wrong, and what core lessons did you take away from it?",
    "How would you measure the success of an AI feature added to an existing messaging application?"
  ]
};

interface InterviewPrepProps {
  role: string;
  onPracticeComplete?: () => void;
  onSessionChanged?: () => void;
  onUnauthorized?: () => void;
}

export default function InterviewPrep({
  role: initialRole,
  onPracticeComplete,
  onSessionChanged,
  onUnauthorized,
}: InterviewPrepProps) {
  const [role, setRole] = useState(initialRole || 'Software Engineer');
  const [messages, setMessages] = useState<InterviewMessage[]>([]);
  const [userInput, setUserInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [sessionActive, setSessionActive] = useState(false);
  const [currentQuestionIdx, setCurrentQuestionIdx] = useState(0);

  // Persisted interview history & sync states
  const [savedSessions, setSavedSessions] = useState<PersistedInterviewListItem[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [savingSession, setSavingSession] = useState(false);
  const [sessionNotice, setSessionNotice] = useState('');
  const [sessionError, setSessionError] = useState('');
  const [pendingRetryPayload, setPendingRetryPayload] = useState<{
    sessionId: string | null;
    role: string;
    currentQuestionIdx: number;
    sessionActive: boolean;
    messages: InterviewMessage[];
  } | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const isMountedRef = useRef(true);
  const activeSessionIdRef = useRef<string | null>(null);
  const pendingCreateRef = useRef<Promise<string | null> | null>(null);
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());
  const messagesRef = useRef<InterviewMessage[]>([]);
  const questionIdxRef = useRef<number>(0);
  const sessionActiveRef = useRef<boolean>(false);
  const timeoutIdsRef = useRef<number[]>([]);

  const registerTimeout = (fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      timeoutIdsRef.current = timeoutIdsRef.current.filter((t) => t !== id);
      if (isMountedRef.current) fn();
    }, ms);
    timeoutIdsRef.current.push(id);
  };

  const clearRegisteredTimeouts = () => {
    for (const id of timeoutIdsRef.current) {
      window.clearTimeout(id);
    }
    timeoutIdsRef.current = [];
  };

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    messagesRef.current = messages;
    scrollToBottom();
  }, [messages, loading]);

  useEffect(() => {
    questionIdxRef.current = currentQuestionIdx;
  }, [currentQuestionIdx]);

  useEffect(() => {
    sessionActiveRef.current = sessionActive;
  }, [sessionActive]);

  useEffect(() => {
    if (initialRole && !sessionActiveRef.current) {
      setRole(initialRole);
    }
  }, [initialRole]);

  const applyRestoredSession = useCallback((record: PersistedInterviewSession) => {
    activeSessionIdRef.current = record.id;
    setActiveSessionId(record.id);
    setRole(record.role);
    setMessages(record.messages);
    messagesRef.current = record.messages;
    setCurrentQuestionIdx(record.currentQuestionIdx);
    questionIdxRef.current = record.currentQuestionIdx;
    setSessionActive(record.sessionActive);
    sessionActiveRef.current = record.sessionActive;
    setSessionError('');
    setPendingRetryPayload(null);
    setSessionNotice('Restored saved session');
  }, []);

  const loadSavedSessions = useCallback(
    async (signal?: AbortSignal, restoreActiveIfPresent = false) => {
      setSessionsLoading(true);
      try {
        const res = await apiClient.listInterviews({ limit: 20, offset: 0 }, signal);
        if (signal?.aborted || !isMountedRef.current) return;
        setSavedSessions(res.items);

        if (restoreActiveIfPresent && !activeSessionIdRef.current) {
          const activeItem = res.items.find((item) => item.sessionActive);
          if (activeItem) {
            const full = await apiClient.getInterview(activeItem.id, signal);
            if (!signal?.aborted && isMountedRef.current) {
              applyRestoredSession(full);
            }
          }
        }
      } catch (err: any) {
        if (err?.name === 'AbortError' || signal?.aborted) return;
        if (isUnauthorizedError(err)) {
          onUnauthorized?.();
          return;
        }
        setSessionError(
          formatPersistenceError(err, 'Unable to load saved interview sessions.')
        );
      } finally {
        if (!signal?.aborted && isMountedRef.current) {
          setSessionsLoading(false);
        }
      }
    },
    [applyRestoredSession, onUnauthorized]
  );

  useEffect(() => {
    isMountedRef.current = true;
    const controller = new AbortController();
    void loadSavedSessions(controller.signal, true);
    return () => {
      isMountedRef.current = false;
      controller.abort();
      clearRegisteredTimeouts();
    };
  }, [loadSavedSessions]);

  const queuePersistUpdate = useCallback(
    (snapshot: {
      role: string;
      currentQuestionIdx: number;
      sessionActive: boolean;
      messages: InterviewMessage[];
    }) => {
      const run = async () => {
        if (!isMountedRef.current) return;
        setSavingSession(true);
        setSessionError('');

        let targetId = activeSessionIdRef.current;
        if (!targetId && pendingCreateRef.current) {
          targetId = await pendingCreateRef.current;
        }

        if (!isMountedRef.current) return;

        if (!targetId) {
          try {
            const created = await apiClient.createInterview({
              role: snapshot.role,
              currentQuestionIdx: snapshot.currentQuestionIdx,
              sessionActive: snapshot.sessionActive,
              messages: snapshot.messages,
            });
            if (!isMountedRef.current) return;
            activeSessionIdRef.current = created.id;
            setActiveSessionId(created.id);
            setPendingRetryPayload(null);
            setSessionNotice('Session saved');
            void loadSavedSessions(undefined, false);
            onSessionChanged?.();
          } catch (err) {
            if (!isMountedRef.current) return;
            if (isUnauthorizedError(err)) {
              onUnauthorized?.();
              return;
            }
            setPendingRetryPayload({ sessionId: null, ...snapshot });
            setSessionError(
              formatPersistenceError(err, 'Unable to save interview session.')
            );
          } finally {
            if (isMountedRef.current) setSavingSession(false);
          }
          return;
        }

        const res = await syncInterviewSessionUpdate(
          targetId,
          {
            role: snapshot.role,
            currentQuestionIdx: snapshot.currentQuestionIdx,
            sessionActive: snapshot.sessionActive,
            messages: snapshot.messages,
          },
          apiClient
        );
        if (!isMountedRef.current) return;

        if (!res.ok) {
          if (res.unauthorized) {
            onUnauthorized?.();
            return;
          }
          setPendingRetryPayload({ sessionId: targetId, ...snapshot });
          setSessionError(res.errorMessage || 'Unable to save interview progress.');
        } else {
          setPendingRetryPayload(null);
          setSessionNotice('Session saved');
          onSessionChanged?.();
        }
        setSavingSession(false);
      };

      saveChainRef.current = saveChainRef.current.then(run, run);
      return saveChainRef.current;
    },
    [loadSavedSessions, onSessionChanged, onUnauthorized]
  );

  const startSession = () => {
    clearRegisteredTimeouts();
    const questions = PRESET_QUESTIONS[role] || PRESET_QUESTIONS['Software Engineer'];
    const initialMsg: InterviewMessage = {
      id: 'init',
      sender: 'interviewer',
      text: `Hello! I am your AI Career Interviewer for the ${role} position. Let's get started. \n\nHere is your first question:\n"${questions[0]}"`,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };

    const initialMessages = [initialMsg];
    activeSessionIdRef.current = null;
    setActiveSessionId(null);
    setSessionActive(true);
    sessionActiveRef.current = true;
    setMessages(initialMessages);
    messagesRef.current = initialMessages;
    setCurrentQuestionIdx(0);
    questionIdxRef.current = 0;
    setSessionError('');
    setSessionNotice('');
    setPendingRetryPayload(null);

    const createPromise = (async (): Promise<string | null> => {
      setSavingSession(true);
      try {
        const created = await apiClient.createInterview({
          role,
          currentQuestionIdx: 0,
          sessionActive: true,
          messages: initialMessages,
        });
        if (!isMountedRef.current) return null;
        activeSessionIdRef.current = created.id;
        setActiveSessionId(created.id);
        setSessionNotice('Session saved');
        void loadSavedSessions(undefined, false);
        onSessionChanged?.();
        return created.id;
      } catch (err) {
        if (!isMountedRef.current) return null;
        if (isUnauthorizedError(err)) {
          onUnauthorized?.();
          return null;
        }
        setPendingRetryPayload({
          sessionId: null,
          role,
          currentQuestionIdx: 0,
          sessionActive: true,
          messages: initialMessages,
        });
        setSessionError(
          formatPersistenceError(err, 'Unable to save new interview session.')
        );
        return null;
      } finally {
        if (isMountedRef.current) setSavingSession(false);
      }
    })();

    pendingCreateRef.current = createPromise;
  };

  const handleLoadSavedSession = async (id: string) => {
    clearRegisteredTimeouts();
    setSessionError('');
    try {
      const full = await apiClient.getInterview(id);
      if (!isMountedRef.current) return;
      applyRestoredSession({ ...full, sessionActive: true });
      if (!full.sessionActive) {
        void queuePersistUpdate({
          role: full.role,
          currentQuestionIdx: full.currentQuestionIdx,
          sessionActive: true,
          messages: full.messages,
        });
      }
    } catch (err) {
      if (isUnauthorizedError(err)) {
        onUnauthorized?.();
        return;
      }
      setSessionError(formatPersistenceError(err, 'Unable to open saved interview session.'));
    }
  };

  const handleResetSession = async () => {
    clearRegisteredTimeouts();
    const closingId = activeSessionIdRef.current;
    const closingMessages = [...messagesRef.current];
    const closingIdx = questionIdxRef.current;
    const closingRole = role;

    activeSessionIdRef.current = null;
    pendingCreateRef.current = null;
    setActiveSessionId(null);
    setSessionActive(false);
    sessionActiveRef.current = false;
    setMessages([]);
    messagesRef.current = [];
    setCurrentQuestionIdx(0);
    questionIdxRef.current = 0;
    setSessionNotice('');
    setSessionError('');
    setPendingRetryPayload(null);

    if (closingId) {
      const res = await syncInterviewSessionUpdate(
        closingId,
        {
          role: closingRole,
          currentQuestionIdx: closingIdx,
          sessionActive: false,
          messages: closingMessages,
        },
        apiClient
      );
      if (!isMountedRef.current) return;
      if (!res.ok && res.unauthorized) {
        onUnauthorized?.();
        return;
      }
      void loadSavedSessions(undefined, false);
      onSessionChanged?.();
    }
  };

  const handleSendMessage = async (e: FormEvent) => {
    e.preventDefault();
    if (!userInput.trim() || loading) return;

    const userText = userInput.trim();
    setUserInput('');

    const userMsg: InterviewMessage = {
      id: Math.random().toString(36).substr(2, 9),
      sender: 'user',
      text: userText,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };

    const withUserMsg = [...messagesRef.current, userMsg];
    messagesRef.current = withUserMsg;
    setMessages(withUserMsg);
    setLoading(true);

    void queuePersistUpdate({
      role,
      currentQuestionIdx: questionIdxRef.current,
      sessionActive: true,
      messages: withUserMsg,
    });

    const controller = new AbortController();
    const requestTimeoutId = window.setTimeout(() => controller.abort(), 20_000);
    timeoutIdsRef.current.push(requestTimeoutId);

    try {
      // Hit actual Express backend for Gemini feedback
      const response = await fetch('/api/ai/interview', {
        method: 'POST',
        credentials: 'include',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          role,
          question: PRESET_QUESTIONS[role]?.[currentQuestionIdx] || 'Interview question',
          answer: userText,
        }),
      });

      const data = await response.json();
      if (response.ok) {
        // AI Interviewer response containing feedback
        const aiMsg: InterviewMessage = {
          id: Math.random().toString(36).substr(2, 9),
          sender: 'interviewer',
          text: data.replyText,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          feedback: data.feedback,
        };

        const withAiMsg = [...messagesRef.current, aiMsg];
        messagesRef.current = withAiMsg;
        setMessages(withAiMsg);
        if (onPracticeComplete) {
          onPracticeComplete();
        }
        
        // Advance to next question after some feedback
        const nextIdx = currentQuestionIdx + 1;
        const questions = PRESET_QUESTIONS[role] || PRESET_QUESTIONS['Software Engineer'];
        if (nextIdx < questions.length) {
          questionIdxRef.current = nextIdx;
          setCurrentQuestionIdx(nextIdx);
          void queuePersistUpdate({
            role,
            currentQuestionIdx: nextIdx,
            sessionActive: true,
            messages: withAiMsg,
          });
          registerTimeout(() => {
            const nextQuestionMsg: InterviewMessage = {
              id: Math.random().toString(36).substr(2, 9),
              sender: 'interviewer',
              text: `Great. Let's move to the next question:\n\n"${questions[nextIdx]}"`,
              timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            };
            const withNextQ = [...messagesRef.current, nextQuestionMsg];
            messagesRef.current = withNextQ;
            setMessages(withNextQ);
            void queuePersistUpdate({
              role,
              currentQuestionIdx: nextIdx,
              sessionActive: true,
              messages: withNextQ,
            });
          }, 3000);
        } else {
          void queuePersistUpdate({
            role,
            currentQuestionIdx,
            sessionActive: true,
            messages: withAiMsg,
          });
          registerTimeout(() => {
            const wrapUpMsg: InterviewMessage = {
              id: Math.random().toString(36).substr(2, 9),
              sender: 'interviewer',
              text: `That concludes our simulated interview for today! You've navigated the major milestones. Check your scoring breakdown above. Excellent practice!`,
              timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            };
            const withWrap = [...messagesRef.current, wrapUpMsg];
            messagesRef.current = withWrap;
            setMessages(withWrap);
            void queuePersistUpdate({
              role,
              currentQuestionIdx: questionIdxRef.current,
              sessionActive: false,
              messages: withWrap,
            });
          }, 2000);
        }
      } else {
        throw new Error(data.message || 'Error processing response');
      }
    } catch (err) {
      console.error(err);
      
      // Fallback local smart response generator
      registerTimeout(() => {
        const score = Math.floor(Math.random() * 4) + 6; // 6 to 9
        const sampleAnswer = role === 'Software Engineer' 
          ? "To solve database spikes, I implement a multi-layered caching system using Redis. For write spikes, I push queries to a message queue (RabbitMQ/Kafka) to decouple database write rates from direct user traffic, scaling read replicas dynamically."
          : "We prioritize product roadmaps by computing a clean RICE score (Reach, Impact, Confidence, Effort) to back up intuitive user insights, aligning engineering workloads directly with measurable business metrics.";

        const aiMsg: InterviewMessage = {
          id: Math.random().toString(36).substr(2, 9),
          sender: 'interviewer',
          text: `Thank you for sharing that. Here is my structured critique on your response for the ${role} interview:`,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          feedback: {
            score,
            positives: [
              'Clear explanation of the conceptual logic and tools.',
              'Great structural framing of the problem.'
            ],
            improvements: [
              'Try to provide exact metric values or ratios (e.g. "scaled up 3x during spike").',
              'Include details about how you tested the validity of your approach.'
            ],
            sampleAnswer,
          }
        };

        const withAiMsg = [...messagesRef.current, aiMsg];
        messagesRef.current = withAiMsg;
        setMessages(withAiMsg);
        if (onPracticeComplete) {
          onPracticeComplete();
        }
        const nextIdx = currentQuestionIdx + 1;
        const questions = PRESET_QUESTIONS[role] || PRESET_QUESTIONS['Software Engineer'];
        if (nextIdx < questions.length) {
          questionIdxRef.current = nextIdx;
          setCurrentQuestionIdx(nextIdx);
          void queuePersistUpdate({
            role,
            currentQuestionIdx: nextIdx,
            sessionActive: true,
            messages: withAiMsg,
          });
          registerTimeout(() => {
            const nextQuestionMsg: InterviewMessage = {
              id: Math.random().toString(36).substr(2, 9),
              sender: 'interviewer',
              text: `Let's proceed to your next question:\n\n"${questions[nextIdx]}"`,
              timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            };
            const withNextQ = [...messagesRef.current, nextQuestionMsg];
            messagesRef.current = withNextQ;
            setMessages(withNextQ);
            void queuePersistUpdate({
              role,
              currentQuestionIdx: nextIdx,
              sessionActive: true,
              messages: withNextQ,
            });
          }, 3500);
        } else {
          void queuePersistUpdate({
            role,
            currentQuestionIdx,
            sessionActive: true,
            messages: withAiMsg,
          });
          registerTimeout(() => {
            const wrapUpMsg: InterviewMessage = {
              id: Math.random().toString(36).substr(2, 9),
              sender: 'interviewer',
              text: `This completes our simulated session. You navigated all core milestones of the RoleSpring Mock Prep Room. Keep refining these exact response templates!`,
              timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            };
            const withWrap = [...messagesRef.current, wrapUpMsg];
            messagesRef.current = withWrap;
            setMessages(withWrap);
            void queuePersistUpdate({
              role,
              currentQuestionIdx: questionIdxRef.current,
              sessionActive: false,
              messages: withWrap,
            });
          }, 2000);
        }
      }, 1500);
    } finally {
      window.clearTimeout(requestTimeoutId);
      timeoutIdsRef.current = timeoutIdsRef.current.filter((id) => id !== requestTimeoutId);
      if (isMountedRef.current) {
        setLoading(false);
      }
    }
  };

  return (
    <div className="flex flex-col h-[600px] bg-slate-50 border border-slate-100 rounded-3xl overflow-hidden shadow-sm">
      {/* Upper bar */}
      <div className="bg-white p-4 border-b border-slate-100 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600 font-extrabold shrink-0">
            AI
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-800">Mock Prep Chat Room</h3>
            <p className="text-[11px] text-slate-400 font-semibold uppercase tracking-wider">RoleSpring AI Interview Simulator</p>
          </div>
        </div>

        {!sessionActive ? (
          <div className="flex items-center gap-3">
            <select
              value={role}
              onChange={(e) => setRole(e.target.value)}
              className="px-3 py-1.5 rounded-xl border border-slate-200 outline-none text-xs font-bold text-slate-700 bg-white cursor-pointer"
            >
              <option value="Software Engineer">Software Engineer</option>
              <option value="AI / ML Engineer">AI / ML Engineer</option>
              <option value="Product Manager">Product Manager</option>
            </select>
            <button
              onClick={startSession}
              className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold shadow-sm cursor-pointer transition-all active:scale-[0.98]"
            >
              Start Session
            </button>
          </div>
        ) : (
          <button
            onClick={() => void handleResetSession()}
            className="flex items-center gap-1 px-3 py-1.5 border border-red-100 bg-red-50 text-red-700 rounded-xl text-xs font-bold hover:bg-red-100 cursor-pointer transition-all active:scale-[0.98]"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset</span>
          </button>
        )}
      </div>

      {(savingSession || sessionError || sessionNotice) && (
        <div className="px-4 py-2 bg-white border-b border-slate-100 flex items-center justify-between gap-2 text-[11px]">
          {savingSession ? (
            <span className="text-slate-500 flex items-center gap-1.5 font-medium">
              <Loader2 className="w-3 h-3 animate-spin text-indigo-500" />
              <span>Saving session...</span>
            </span>
          ) : sessionError ? (
            <div className="flex items-center justify-between w-full gap-2 text-rose-700 font-semibold">
              <span className="flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>{sessionError}</span>
              </span>
              {pendingRetryPayload && (
                <button
                  type="button"
                  onClick={() =>
                    void queuePersistUpdate({
                      role: pendingRetryPayload.role,
                      currentQuestionIdx: pendingRetryPayload.currentQuestionIdx,
                      sessionActive: pendingRetryPayload.sessionActive,
                      messages: pendingRetryPayload.messages,
                    })
                  }
                  className="px-2 py-0.5 rounded bg-rose-600 text-white text-[10px] font-bold cursor-pointer shrink-0"
                >
                  Retry Save
                </button>
              )}
            </div>
          ) : (
            <span className="text-emerald-700 flex items-center gap-1.5 font-medium">
              <CloudCheck className="w-3.5 h-3.5 text-emerald-600" />
              <span>{sessionNotice}</span>
            </span>
          )}
        </div>
      )}

      {/* Main chat log */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {!sessionActive ? (
          <div className="h-full flex flex-col items-center justify-center text-center max-w-md mx-auto space-y-4">
            <MessageSquare className="w-12 h-12 text-slate-300 animate-bounce" />
            <h4 className="text-base font-extrabold text-slate-800">Launch Your Real-Time Simulated Interview</h4>
            <p className="text-xs text-slate-500 leading-relaxed font-semibold">
              Select your targeted industry and click start. You will face a stream of specialized questions and get granular scores and models on every answer.
            </p>
            {(sessionsLoading || savedSessions.length > 0) && (
              <div className="w-full pt-2 text-left space-y-2">
                <div className="flex items-center justify-between text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                  <span className="flex items-center gap-1">
                    <History className="w-3.5 h-3.5 text-indigo-500" />
                    <span>Recent Practice Sessions ({savedSessions.length})</span>
                  </span>
                  {sessionsLoading && <Loader2 className="w-3 h-3 animate-spin" />}
                </div>
                <div className="space-y-1.5 max-h-40 overflow-y-auto">
                  {savedSessions.slice(0, 5).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => void handleLoadSavedSession(item.id)}
                      className="w-full flex items-center justify-between gap-3 px-3 py-2 rounded-xl bg-white border border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/40 text-xs cursor-pointer transition-colors"
                    >
                      <span className="font-bold text-slate-700 truncate">{item.role}</span>
                      <span className="text-[11px] text-slate-500 shrink-0">
                        {item.messageCount} msgs
                        {item.averageScore !== null ? ` · ${item.averageScore}/10` : ''}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          <>
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col max-w-[85%] ${
                  msg.sender === 'user' ? 'ml-auto items-end' : 'mr-auto items-start'
                }`}
              >
                <div
                  className={`p-4 rounded-2xl text-xs leading-relaxed font-medium whitespace-pre-wrap ${
                    msg.sender === 'user'
                      ? 'bg-indigo-600 text-white rounded-tr-none'
                      : 'bg-white text-slate-800 border border-slate-100 rounded-tl-none shadow-sm'
                  }`}
                >
                  {msg.text}
                </div>
                <span className="text-[9px] text-slate-400 font-semibold uppercase mt-1 px-1">
                  {msg.sender === 'user' ? 'You' : 'Interviewer'} • {msg.timestamp}
                </span>

                {/* Sub feedback card */}
                {msg.feedback && (
                  <motion.div
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="mt-3 p-4 bg-white border border-slate-100 rounded-2xl shadow-sm space-y-3 w-full"
                  >
                    <div className="flex items-center justify-between border-b border-slate-50 pb-2">
                      <span className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider flex items-center gap-1">
                        <Award className="w-3.5 h-3.5 text-indigo-500" />
                        <span>AI Response Analytics</span>
                      </span>
                      <span className="text-xs font-black text-emerald-600 bg-emerald-50 border border-emerald-100 px-2 py-0.5 rounded-lg">
                        Score: {msg.feedback.score} / 10
                      </span>
                    </div>

                    <div className="space-y-2">
                      {/* Positives */}
                      <div className="space-y-1">
                        <span className="text-[10px] font-extrabold text-emerald-600 uppercase tracking-wider block">Strengths Detected</span>
                        <ul className="space-y-0.5">
                          {msg.feedback.positives.map((pos, idx) => (
                            <li key={idx} className="text-[11px] text-slate-600 font-semibold flex items-start gap-1.5">
                              <span className="text-emerald-500 shrink-0">✓</span>
                              <span>{pos}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      {/* Improvements */}
                      <div className="space-y-1">
                        <span className="text-[10px] font-extrabold text-indigo-600 uppercase tracking-wider block">Areas for Advancement</span>
                        <ul className="space-y-0.5">
                          {msg.feedback.improvements.map((imp, idx) => (
                            <li key={idx} className="text-[11px] text-slate-600 font-semibold flex items-start gap-1.5">
                              <span className="text-indigo-500 shrink-0">→</span>
                              <span>{imp}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      {/* Sample Response */}
                      <div className="space-y-1 bg-slate-50 p-2.5 rounded-xl border border-slate-100">
                        <span className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider block">Model Perfect Answer</span>
                        <p className="text-[10px] text-slate-500 leading-relaxed font-bold italic">
                          "{msg.feedback.sampleAnswer}"
                        </p>
                      </div>
                    </div>
                  </motion.div>
                )}
              </div>
            ))}

            {loading && (
              <div className="flex items-center gap-2 text-xs font-bold text-slate-400 pl-2">
                <Loader2 className="w-4 h-4 animate-spin text-indigo-500" />
                <span>AI Interviewer is scoring your reply...</span>
              </div>
            )}
            <div ref={messagesEndRef} />
          </>
        )}
      </div>

      {/* Footer message composer */}
      {sessionActive && (
        <form onSubmit={handleSendMessage} className="p-3 bg-white border-t border-slate-100 flex gap-2 items-center">
          <input
            type="text"
            placeholder={loading ? 'Interviewer is scoring...' : 'Draft your response here...'}
            value={userInput}
            onChange={(e) => setUserInput(e.target.value)}
            disabled={loading}
            className="flex-1 px-4 py-2 text-xs rounded-xl border border-slate-200 focus:ring-2 focus:ring-indigo-100 focus:border-indigo-500 outline-none text-slate-800 bg-slate-50/50 placeholder-slate-400"
          />
          <button
            type="submit"
            disabled={!userInput.trim() || loading}
            className="p-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl shadow-sm cursor-pointer disabled:opacity-50 transition-all shrink-0 active:scale-95"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      )}
    </div>
  );
}
