import { useState } from 'react';
import { motion } from 'motion/react';
import { User } from '../types';
import RoadmapView from './RoadmapView';
import ResumeAnalyzer from './ResumeAnalyzer';
import InterviewPrep from './InterviewPrep';
import JobExplorer from './JobExplorer';
import { LogOut, Compass, FileText, Laptop, Search, User as UserIcon, Sparkles, TrendingUp, Award, Clock } from 'lucide-react';

interface DashboardProps {
  user: User;
  onLogout: () => void;
}

type TabType = 'roadmap' | 'resume' | 'interview' | 'jobs';

export default function Dashboard({ user, onLogout }: DashboardProps) {
  const [activeTab, setActiveTab] = useState<TabType>('roadmap');
  const [targetRole, setTargetRole] = useState(user.targetRole || 'Software Engineer');
  const [skills, setSkills] = useState<string[]>(user.skills || []);
  const [completedGoalsCount, setCompletedGoalsCount] = useState(3);
  const [practiceRuns, setPracticeRuns] = useState(2);

  // Dynamic calculations based on active state
  const dynamicMatchLevel = Math.min(100, Math.max(50, 50 + skills.length * 7));

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Header Bar */}
      <header className="bg-white border-b border-slate-100 shadow-sm sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            {/* Elegant brand symbol */}
            <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-indigo-600 to-indigo-500 text-white flex items-center justify-center font-black text-lg shadow-md shadow-indigo-600/15">
              A
            </div>
            <div>
              <h1 className="text-base font-black text-slate-800 tracking-tight leading-tight">Anshu CareerAI</h1>
              <p className="text-[10px] text-slate-400 font-extrabold tracking-wider uppercase">Active Mentorship Hub</p>
            </div>
          </div>

          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-100">
              <UserIcon className="w-4 h-4 text-slate-400" />
              <span className="text-xs font-bold text-slate-700">{user.name}</span>
            </div>
            <button
              id="dashboard-logout-btn"
              onClick={onLogout}
              className="p-2.5 text-slate-400 hover:text-red-500 rounded-xl hover:bg-red-50/50 cursor-pointer transition-all border border-transparent hover:border-red-100"
              title="Logout session"
            >
              <LogOut className="w-5 h-5" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Container */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        {/* Upper mini-metrics bar */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* Card 1 */}
          <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-sm flex items-center gap-4 hover:shadow-md transition-shadow">
            <div className="p-3 bg-indigo-50 text-indigo-600 rounded-xl">
              <Award className="w-5 h-5" />
            </div>
            <div className="overflow-hidden">
              <span className="text-[10px] text-slate-400 font-extrabold uppercase tracking-wider block">Target Career</span>
              <span className="text-xs font-bold text-slate-700 block truncate" title={targetRole}>
                {targetRole}
              </span>
            </div>
          </div>

          {/* Card 2 */}
          <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-sm flex items-center gap-4 hover:shadow-md transition-shadow">
            <div className="p-3 bg-emerald-50 text-emerald-600 rounded-xl">
              <Sparkles className="w-5 h-5 animate-pulse" />
            </div>
            <div>
              <span className="text-[10px] text-slate-400 font-extrabold uppercase tracking-wider block">Profile Score</span>
              <span className="text-xs font-bold text-slate-700 block">{dynamicMatchLevel}% Match Level</span>
            </div>
          </div>

          {/* Card 3 */}
          <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-sm flex items-center gap-4 hover:shadow-md transition-shadow">
            <div className="p-3 bg-amber-50 text-amber-600 rounded-xl">
              <Clock className="w-5 h-5" />
            </div>
            <div>
              <span className="text-[10px] text-slate-400 font-extrabold uppercase tracking-wider block">Completed Goals</span>
              <span className="text-xs font-bold text-slate-700 block">{completedGoalsCount} Roadmap Phases</span>
            </div>
          </div>

          {/* Card 4 */}
          <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-sm flex items-center gap-4 hover:shadow-md transition-shadow">
            <div className="p-3 bg-purple-50 text-purple-600 rounded-xl">
              <TrendingUp className="w-5 h-5" />
            </div>
            <div>
              <span className="text-[10px] text-slate-400 font-extrabold uppercase tracking-wider block">Interview prep</span>
              <span className="text-xs font-bold text-slate-700 block">{practiceRuns} Practice Runs</span>
            </div>
          </div>
        </div>

        {/* Tab Interface Section */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          {/* Navigation Sidebar */}
          <div className="lg:col-span-3 space-y-3">
            <h3 className="text-xs uppercase font-extrabold tracking-wider text-slate-400 px-2">Navigation Modules</h3>
            
            <nav className="space-y-1.5" aria-label="Sidebar Navigation">
              {/* Tab 1 */}
              <button
                onClick={() => setActiveTab('roadmap')}
                className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl font-bold text-xs transition-all text-left cursor-pointer ${
                  activeTab === 'roadmap'
                    ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/10'
                    : 'bg-white hover:bg-slate-50 text-slate-600 border border-slate-100'
                }`}
              >
                <Compass className="w-4 h-4 shrink-0" />
                <span>AI Career Roadmap</span>
              </button>

              {/* Tab 2 */}
              <button
                onClick={() => setActiveTab('resume')}
                className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl font-bold text-xs transition-all text-left cursor-pointer ${
                  activeTab === 'resume'
                    ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/10'
                    : 'bg-white hover:bg-slate-50 text-slate-600 border border-slate-100'
                }`}
              >
                <FileText className="w-4 h-4 shrink-0" />
                <span>Holographic Resume Optimizer</span>
              </button>

              {/* Tab 3 */}
              <button
                onClick={() => setActiveTab('interview')}
                className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl font-bold text-xs transition-all text-left cursor-pointer ${
                  activeTab === 'interview'
                    ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/10'
                    : 'bg-white hover:bg-slate-50 text-slate-600 border border-slate-100'
                }`}
              >
                <Laptop className="w-4 h-4 shrink-0" />
                <span>Mock Prep Room</span>
              </button>

              {/* Tab 4 */}
              <button
                onClick={() => setActiveTab('jobs')}
                className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl font-bold text-xs transition-all text-left cursor-pointer ${
                  activeTab === 'jobs'
                    ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/10'
                    : 'bg-white hover:bg-slate-50 text-slate-600 border border-slate-100'
                }`}
              >
                <Search className="w-4 h-4 shrink-0" />
                <span>Industry Job Matcher</span>
              </button>
            </nav>

            {/* Quick Profile Segment */}
            <div className="p-4 bg-white border border-slate-100 rounded-2xl shadow-sm text-center space-y-2 pt-6">
              <div className="w-12 h-12 rounded-full bg-slate-100 mx-auto flex items-center justify-center text-slate-500 font-black text-sm">
                {user.name
                  .split(' ')
                  .map((n) => n[0])
                  .join('')
                  .slice(0, 2)
                  .toUpperCase()}
              </div>
              <div>
                <h4 className="text-xs font-extrabold text-slate-800">{user.name}</h4>
                <p className="text-[10px] text-slate-400 font-semibold">{user.email}</p>
              </div>
            </div>
          </div>

          {/* Active View Panel */}
          <div className="lg:col-span-9">
            {activeTab === 'roadmap' && (
              <RoadmapView 
                user={user} 
                targetRole={targetRole}
                setTargetRole={setTargetRole}
                skills={skills}
                setSkills={setSkills}
                onCompletedTasksChange={(count) => setCompletedGoalsCount(count)}
              />
            )}
            {activeTab === 'resume' && <ResumeAnalyzer targetRole={targetRole} />}
            {activeTab === 'interview' && (
              <InterviewPrep 
                role={targetRole} 
                onPracticeComplete={() => setPracticeRuns(prev => prev + 1)}
              />
            )}
            {activeTab === 'jobs' && (
              <JobExplorer 
                userSkills={skills} 
                userTargetRole={targetRole}
                onAddSkills={(newSkills) => {
                  setSkills(prev => {
                    const updated = [...prev];
                    newSkills.forEach(sk => {
                      if (!updated.includes(sk)) {
                        updated.push(sk);
                      }
                    });
                    return updated;
                  });
                }}
              />
            )}
          </div>
        </div>
      </main>

      {/* Mini signature bottom */}
      <footer className="bg-white border-t border-slate-100 py-6">
        <div className="max-w-7xl mx-auto px-4 text-center text-[10px] text-slate-400 font-extrabold uppercase tracking-wider">
          Anshu CareerAI Research Ecosystem • All rights reserved
        </div>
      </footer>
    </div>
  );
}
