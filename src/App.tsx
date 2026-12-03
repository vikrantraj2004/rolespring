import { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import Carousel from './components/Carousel';
import LoginForm from './components/LoginForm';
import Dashboard from './components/Dashboard';
import { User } from './types';
import { Sparkles, Brain, Award, ShieldCheck, Cpu } from 'lucide-react';

export default function App() {
  const [user, setUser] = useState<User | null>(null);

  const handleLoginSuccess = (loggedInUser: User) => {
    setUser(loggedInUser);
  };

  const handleLogout = () => {
    setUser(null);
  };

  return (
    <div id="app-container" className="min-h-screen bg-slate-50 text-slate-800 antialiased selection:bg-indigo-500 selection:text-white">
      <AnimatePresence mode="wait">
        {!user ? (
          <motion.div
            key="login-view"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="min-h-screen flex flex-col lg:flex-row relative"
          >
            {/* Left Half - Decorative Branding & Carousel */}
            <div className="w-full lg:w-1/2 bg-slate-950 p-6 sm:p-10 flex flex-col justify-between relative overflow-hidden min-h-[600px] lg:min-h-screen border-b lg:border-b-0 lg:border-r border-white/5">
              {/* Dynamic Abstract Background Lines */}
              <div className="absolute inset-0 z-0">
                <div className="absolute top-1/4 left-1/4 w-[300px] h-[300px] rounded-full bg-indigo-600/10 blur-[100px] animate-pulse" />
                <div className="absolute bottom-1/4 right-1/4 w-[250px] h-[250px] rounded-full bg-emerald-500/5 blur-[80px]" />
              </div>

              {/* Top Left Symbol & Brand Name */}
              <div className="relative z-10 space-y-4">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-indigo-500 to-emerald-400 p-[1.5px] shadow-lg shadow-indigo-500/10 hover:rotate-6 transition-transform duration-300">
                    <div className="w-full h-full rounded-2xl bg-slate-950 flex items-center justify-center">
                      <Brain className="w-6 h-6 text-indigo-400" />
                    </div>
                  </div>
                  <div>
                    <h1 className="text-xl font-black text-white tracking-tight flex items-center gap-1.5 leading-tight">
                      <span>Anshu</span>
                      <span className="text-transparent bg-clip-text bg-gradient-to-r from-indigo-400 to-emerald-400">CareerAI</span>
                    </h1>
                    <span className="text-[9px] uppercase tracking-wider font-extrabold text-slate-500 block leading-none">Intelligence Engine</span>
                  </div>
                </div>

                {/* Tagline */}
                <p className="text-slate-400 text-sm max-w-md font-medium leading-relaxed">
                  Revolutionize your professional trajectory with custom data-driven career roadmaps, holographic resume ATS analysis, and real-time mock interview preparator rooms.
                </p>
              </div>

              {/* Slider Component */}
              <div className="relative z-10 flex-1 flex flex-col justify-center py-8 lg:py-12">
                <Carousel />
              </div>

              {/* Footer text */}
              <div className="relative z-10 text-[10px] text-slate-500 uppercase font-extrabold tracking-wider">
                Anshu CareerAI Research Labs • Version 1.2
              </div>
            </div>

            {/* Right Half - Interactive Login & Anshu Emblem */}
            <div className="w-full lg:w-1/2 p-6 sm:p-12 lg:p-20 bg-slate-50 flex flex-col justify-between min-h-[550px] lg:min-h-screen relative overflow-hidden">
              {/* Background Glow */}
              <div className="absolute inset-0 z-0">
                <div className="absolute top-10 right-10 w-[200px] h-[200px] rounded-full bg-indigo-50 blur-[80px]" />
                <div className="absolute bottom-20 left-10 w-[150px] h-[150px] rounded-full bg-emerald-50/50 blur-[60px]" />
              </div>

              {/* Upper spacer for design symmetry */}
              <div className="hidden lg:block relative z-10" />

              {/* Login/Signup Interactive Form container */}
              <div className="relative z-10 my-auto py-6 sm:py-12 max-w-md mx-auto w-full">
                <div className="bg-white/60 backdrop-blur-md border border-slate-200/50 p-8 rounded-3xl shadow-xl shadow-slate-100/50">
                  <LoginForm onLoginSuccess={handleLoginSuccess} />
                </div>
              </div>

              {/* Bottom Anshu CareerAI Creative Symbol Badge */}
              <div className="relative z-10 text-center space-y-3 pt-6 border-t border-slate-200/50 max-w-sm mx-auto w-full">
                <div className="inline-flex items-center gap-1.5 px-3 py-1 bg-white border border-slate-200 rounded-full shadow-sm text-[10px] text-slate-500 font-extrabold tracking-wide uppercase">
                  <Cpu className="w-3.5 h-3.5 text-indigo-500 animate-spin-slow" />
                  <span>Anshu CareerAI Signature Lab</span>
                </div>
                
                {/* Emblem icon overlay */}
                <div className="flex justify-center items-center gap-1.5 text-slate-400">
                  <Award className="w-5 h-5 text-indigo-500" />
                  <span className="text-[11px] font-black text-slate-600 uppercase tracking-widest">A N S H U • C A R E E R • A I</span>
                </div>
                
                <p className="text-[10px] text-slate-400 font-bold leading-relaxed">
                  Engineered under the direct system guidance of Anshu Namwal. Leveraging state-of-the-art predictive engineering and high-fidelity LLMs.
                </p>
              </div>
            </div>
          </motion.div>
        ) : (
          <motion.div
            key="dashboard-view"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          >
            <Dashboard user={user} onLogout={handleLogout} />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
