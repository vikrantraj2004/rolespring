import { useState, FormEvent } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Mail, Lock, User, Briefcase, ArrowRight, Sparkles, CheckCircle2, ShieldAlert } from 'lucide-react';
import { User as UserType } from '../types';

interface LoginFormProps {
  onLoginSuccess: (user: UserType) => void;
}

const USERS_KEY = 'anshu_careerai_users';

const preconfiguredUser = {
  name: 'Anshu Namwal',
  email: 'anshu@careerai.dev',
  password: 'anshu123',
  targetRole: 'AI / ML Engineer',
  skills: ['React', 'TypeScript', 'Node.js', 'AWS', 'Communication'],
};

export default function LoginForm({ onLoginSuccess }: LoginFormProps) {
  const [isLogin, setIsLogin] = useState(true);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [targetRole, setTargetRole] = useState('Software Engineer');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');

    if (!email || !password) {
      setError('Please fill in all mandatory fields');
      return;
    }

    if (!isLogin && !name) {
      setError('Please specify your name');
      return;
    }

    setIsLoading(true);

    // Demo-only auth: everything is stored in the browser's localStorage.
    // There is no server-side verification, so treat this purely as a UI
    // demo, not a real authentication system.
    setTimeout(() => {
      try {
        const usersStr = localStorage.getItem(USERS_KEY);
        const users: any[] = usersStr ? JSON.parse(usersStr) : [preconfiguredUser];

        if (isLogin) {
          const userObj = users.find((u) => u.email === email && u.password === password);
          if (!userObj) {
            setError('Invalid email or password');
            setIsLoading(false);
            return;
          }
          setSuccessMsg('Welcome back!');
          setTimeout(() => {
            const { password: _pw, ...publicUser } = userObj;
            onLoginSuccess(publicUser as UserType);
          }, 500);
        } else {
          const exists = users.find((u) => u.email === email);
          if (exists) {
            setError('An account with this email already exists');
            setIsLoading(false);
            return;
          }

          const newUser = {
            name,
            email,
            password,
            targetRole,
            skills: ['Communication', 'Problem Solving', 'Adaptability'],
          };
          users.push(newUser);
          localStorage.setItem(USERS_KEY, JSON.stringify(users));

          setSuccessMsg('Account registered successfully! Logging you in...');
          setTimeout(() => {
            const { password: _pw, ...publicUser } = newUser;
            onLoginSuccess(publicUser as UserType);
          }, 700);
        }
      } catch (err) {
        console.error(err);
        setError('Something went wrong. Please try again.');
        setIsLoading(false);
      }
    }, 500);
  };

  return (
    <div className="w-full max-w-md mx-auto space-y-6">
      <div className="space-y-2 text-center lg:text-left">
        <h2 className="text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">
          {isLogin ? 'Login into Anshu CareerAI' : 'Create Anshu CareerAI Account'}
        </h2>
        <p className="text-sm text-slate-500">
          {isLogin
            ? 'Access your intelligent AI career mentor ecosystem'
            : 'Unleash your full professional potential with advanced AI profiling'}
        </p>
      </div>

      <AnimatePresence mode="wait">
        <motion.div
          key={isLogin ? 'login' : 'register'}
          initial={{ opacity: 0, y: 15 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -15 }}
          transition={{ duration: 0.3 }}
        >
          <form onSubmit={handleSubmit} className="space-y-4">
            {error && (
              <div className="p-3 rounded-lg bg-red-50 text-red-700 border border-red-100 flex items-center gap-2 text-xs font-medium">
                <ShieldAlert className="w-4 h-4 shrink-0 text-red-500" />
                <span>{error}</span>
              </div>
            )}

            {successMsg && (
              <div className="p-3 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-100 flex items-center gap-2 text-xs font-medium">
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-500" />
                <span>{successMsg}</span>
              </div>
            )}

            {!isLogin && (
              <>
                <div className="space-y-1">
                  <label htmlFor="reg-name" className="text-xs font-semibold text-slate-700">Full Name</label>
                  <div className="relative">
                    <User className="absolute left-3 top-3.5 w-4 h-4 text-slate-400" />
                    <input
                      id="reg-name"
                      type="text"
                      placeholder="Anshu Namwal"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 bg-white/70 backdrop-blur-sm transition-all outline-none text-slate-800 placeholder-slate-400 text-sm"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label htmlFor="reg-role" className="text-xs font-semibold text-slate-700">Target Role / Industry</label>
                  <div className="relative">
                    <Briefcase className="absolute left-3 top-3.5 w-4 h-4 text-slate-400" />
                    <select
                      id="reg-role"
                      value={targetRole}
                      onChange={(e) => setTargetRole(e.target.value)}
                      className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 bg-white/70 backdrop-blur-sm transition-all outline-none text-slate-800 text-sm appearance-none cursor-pointer"
                    >
                      <option value="Software Engineer">Software Engineer</option>
                      <option value="AI / ML Engineer">AI / ML Engineer</option>
                      <option value="Product Manager">Product Manager</option>
                      <option value="Data Analyst">Data Analyst</option>
                      <option value="UX/UI Designer">UX/UI Designer</option>
                      <option value="Consultant">Management Consultant</option>
                      <option value="Finance Associate">Finance Associate</option>
                    </select>
                  </div>
                </div>
              </>
            )}

            <div className="space-y-1">
              <label htmlFor="login-email" className="text-xs font-semibold text-slate-700">Email Address</label>
              <div className="relative">
                <Mail className="absolute left-3 top-3.5 w-4 h-4 text-slate-400" />
                <input
                  id="login-email"
                  type="email"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 bg-white/70 backdrop-blur-sm transition-all outline-none text-slate-800 placeholder-slate-400 text-sm"
                  required
                />
              </div>
            </div>

            <div className="space-y-1">
              <label htmlFor="login-pass" className="text-xs font-semibold text-slate-700">Password</label>
              <div className="relative">
                <Lock className="absolute left-3 top-3.5 w-4 h-4 text-slate-400" />
                <input
                  id="login-pass"
                  type="password"
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 bg-white/70 backdrop-blur-sm transition-all outline-none text-slate-800 placeholder-slate-400 text-sm"
                  required
                />
              </div>
            </div>

            <button
              id="auth-submit-btn"
              type="submit"
              disabled={isLoading}
              className="w-full relative flex items-center justify-center gap-2 py-3 px-4 rounded-xl text-white bg-indigo-600 hover:bg-indigo-700 font-semibold text-sm transition-all duration-200 active:scale-[0.98] cursor-pointer shadow-md shadow-indigo-600/10 disabled:opacity-75 disabled:cursor-not-allowed overflow-hidden mt-6"
            >
              {isLoading ? (
                <div className="flex items-center gap-2">
                  <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  <span>Processing request...</span>
                </div>
              ) : (
                <>
                  <span>{isLogin ? 'Sign In to Dashboard' : 'Register AI Profile'}</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>
        </motion.div>
      </AnimatePresence>

      <div className="relative flex py-2 items-center">
        <div className="flex-grow border-t border-slate-200"></div>
        <span className="flex-shrink mx-4 text-slate-400 text-xs font-medium uppercase tracking-wider">or</span>
        <div className="flex-grow border-t border-slate-200"></div>
      </div>

      <div className="text-center">
        <button
          id="toggle-auth-mode"
          onClick={() => {
            setIsLogin(!isLogin);
            setError('');
            setSuccessMsg('');
          }}
          className="text-sm font-semibold text-indigo-600 hover:text-indigo-800 hover:underline transition-all cursor-pointer"
        >
          {isLogin ? 'Create new account' : 'Already have an account? Sign In'}
        </button>
      </div>
    </div>
  );
}
