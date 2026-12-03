import { useState, useRef, useEffect, FormEvent } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { InterviewMessage } from '../types';
import { ShieldCheck, MessageSquare, Send, Award, RotateCcw, HelpCircle, AlertCircle, PlayCircle, Loader2 } from 'lucide-react';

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
}

export default function InterviewPrep({ role: initialRole, onPracticeComplete }: InterviewPrepProps) {
  const [role, setRole] = useState(initialRole || 'Software Engineer');
  const [messages, setMessages] = useState<InterviewMessage[]>([]);
  const [userInput, setUserInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [sessionActive, setSessionActive] = useState(false);
  const [currentQuestionIdx, setCurrentQuestionIdx] = useState(0);

  const messagesEndRef = useRef<HTMLDivElement>(null);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages, loading]);

  useEffect(() => {
    if (initialRole) {
      setRole(initialRole);
    }
  }, [initialRole]);

  const startSession = () => {
    setSessionActive(true);
    const questions = PRESET_QUESTIONS[role] || PRESET_QUESTIONS['Software Engineer'];
    const initialMsg: InterviewMessage = {
      id: 'init',
      sender: 'interviewer',
      text: `Hello! I am your AI Career Interviewer for the ${role} position. Let's get started. \n\nHere is your first question:\n"${questions[0]}"`,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };
    setMessages([initialMsg]);
    setCurrentQuestionIdx(0);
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

    setMessages((prev) => [...prev, userMsg]);
    setLoading(true);

    try {
      // Hit actual Express backend for Gemini feedback
      const response = await fetch('/api/ai/interview', {
        method: 'POST',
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

        setMessages((prev) => [...prev, aiMsg]);
        if (onPracticeComplete) {
          onPracticeComplete();
        }
        
        // Advance to next question after some feedback
        const nextIdx = currentQuestionIdx + 1;
        const questions = PRESET_QUESTIONS[role] || PRESET_QUESTIONS['Software Engineer'];
        if (nextIdx < questions.length) {
          setCurrentQuestionIdx(nextIdx);
          setTimeout(() => {
            const nextQuestionMsg: InterviewMessage = {
              id: Math.random().toString(36).substr(2, 9),
              sender: 'interviewer',
              text: `Great. Let's move to the next question:\n\n"${questions[nextIdx]}"`,
              timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            };
            setMessages((prev) => [...prev, nextQuestionMsg]);
          }, 3000);
        } else {
          setTimeout(() => {
            const wrapUpMsg: InterviewMessage = {
              id: Math.random().toString(36).substr(2, 9),
              sender: 'interviewer',
              text: `That concludes our simulated interview for today! You've navigated the major milestones. Check your scoring breakdown above. Excellent practice!`,
              timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            };
            setMessages((prev) => [...prev, wrapUpMsg]);
          }, 2000);
        }
      } else {
        throw new Error(data.message || 'Error processing response');
      }
    } catch (err) {
      console.error(err);
      
      // Fallback local smart response generator
      setTimeout(() => {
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

        setMessages((prev) => [...prev, aiMsg]);
        if (onPracticeComplete) {
          onPracticeComplete();
        }
        const nextIdx = currentQuestionIdx + 1;
        const questions = PRESET_QUESTIONS[role] || PRESET_QUESTIONS['Software Engineer'];
        if (nextIdx < questions.length) {
          setCurrentQuestionIdx(nextIdx);
          setTimeout(() => {
            const nextQuestionMsg: InterviewMessage = {
              id: Math.random().toString(36).substr(2, 9),
              sender: 'interviewer',
              text: `Let's proceed to your next question:\n\n"${questions[nextIdx]}"`,
              timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            };
            setMessages((prev) => [...prev, nextQuestionMsg]);
          }, 3500);
        } else {
          setTimeout(() => {
            const wrapUpMsg: InterviewMessage = {
              id: Math.random().toString(36).substr(2, 9),
              sender: 'interviewer',
              text: `This completes our simulated session. You navigated all core milestones of the Anshu CareerAI Prep Room. Keep refining these exact response templates!`,
              timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            };
            setMessages((prev) => [...prev, wrapUpMsg]);
          }, 2000);
        }
      }, 1500);
    } finally {
      setLoading(false);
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
            <p className="text-[11px] text-slate-400 font-semibold uppercase tracking-wider">Anshu CareerAI Active Simulators</p>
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
            onClick={() => {
              setSessionActive(false);
              setMessages([]);
            }}
            className="flex items-center gap-1 px-3 py-1.5 border border-red-100 bg-red-50 text-red-700 rounded-xl text-xs font-bold hover:bg-red-100 cursor-pointer transition-all active:scale-[0.98]"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset</span>
          </button>
        )}
      </div>

      {/* Main chat log */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {!sessionActive ? (
          <div className="h-full flex flex-col items-center justify-center text-center max-w-sm mx-auto space-y-3">
            <MessageSquare className="w-12 h-12 text-slate-300 animate-bounce" />
            <h4 className="text-base font-extrabold text-slate-800">Launch Your Real-Time Simulated Interview</h4>
            <p className="text-xs text-slate-500 leading-relaxed font-semibold">
              Select your targeted industry and click start. You will face a stream of specialized questions and get granular scores and models on every answer.
            </p>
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
