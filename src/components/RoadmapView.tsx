import { useState, useEffect } from 'react';
import { motion } from 'motion/react';
import { CareerRoadmap, User } from '../types';
import { Compass, Calendar, Award, CheckSquare, ExternalLink, BookOpen, ChevronRight, Loader2, PlayCircle, PlusCircle, Trash2 } from 'lucide-react';

interface RoadmapViewProps {
  user: User;
  targetRole: string;
  setTargetRole: (role: string) => void;
  skills: string[];
  setSkills: (skills: string[] | ((prev: string[]) => string[])) => void;
  onCompletedTasksChange?: (count: number) => void;
}

export default function RoadmapView({ 
  user, 
  targetRole, 
  setTargetRole, 
  skills, 
  setSkills,
  onCompletedTasksChange 
}: RoadmapViewProps) {
  const [newSkill, setNewSkill] = useState('');
  const [experience, setExperience] = useState('Beginner');
  const [roadmap, setRoadmap] = useState<CareerRoadmap | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [checkedActions, setCheckedActions] = useState<Record<string, boolean>>({});

  const handleAddSkill = () => {
    if (newSkill.trim() && !skills.includes(newSkill.trim())) {
      setSkills(prev => [...prev, newSkill.trim()]);
      setNewSkill('');
    }
  };

  const handleRemoveSkill = (index: number) => {
    setSkills(prev => prev.filter((_, i) => i !== index));
  };

  // Keep parent completed count in sync
  useEffect(() => {
    if (onCompletedTasksChange) {
      let count = 0;
      if (roadmap) {
        roadmap.phases.forEach((_, pIdx) => {
          _.actionItems.forEach((_, aIdx) => {
            if (checkedActions[`${pIdx}-${aIdx}`]) count++;
          });
        });
      } else {
        count = 3; // default initial layout representation
      }
      onCompletedTasksChange(count);
    }
  }, [checkedActions, roadmap, onCompletedTasksChange]);

  const handleGenerateRoadmap = async () => {
    setLoading(true);
    setError('');
    setRoadmap(null);

    try {
      const response = await fetch('/api/ai/roadmap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          role: targetRole,
          currentSkills: skills,
          experienceLevel: experience,
        }),
      });

      const data = await response.json();
      if (response.ok) {
        setRoadmap(data.roadmap);
      } else {
        throw new Error(data.message || 'Failed to generate roadmap');
      }
    } catch (err: any) {
      console.error(err);
      setError('Could not connect to Gemini API. Utilizing Anshu CareerAI Offline Roadmap Engine...');
      
      // Fallback preconfigured intelligent roadmap
      setTimeout(() => {
        const fallback: CareerRoadmap = {
          role: targetRole,
          overview: `Tailored roadmap generated for scaling up as a ${targetRole}. Focuses on filling gaps based on your background.`,
          estimatedTime: experience === 'Beginner' ? '9 - 12 Months' : '4 - 6 Months',
          difficulty: experience as any,
          phases: [
            {
              phaseTitle: 'Phase 1: Core Fundamentals & Paradigm Shifts',
              duration: 'Weeks 1-6',
              description: 'Consolidate fundamental theoretical bases, toolchains, and environment configuration.',
              skillsToLearn: ['Core Language Mechanics', 'Advanced OOP and functional principles', 'Control flow analysis'],
              recommendedResources: [
                { title: 'The Ultimate CareerAI Core Pathway', type: 'course', url: '#' },
                { title: 'Systematic Engineering Design Patterns', type: 'book', url: '#' }
              ],
              actionItems: [
                'Set up local sandboxes, debuggers, and Git workflows',
                'Write 5 robust pipeline scripts using asynchronous patterns',
                'Analyze target role job descriptions to catalog standard tech'
              ]
            },
            {
              phaseTitle: 'Phase 2: Architectural Construction & Advanced Workflows',
              duration: 'Weeks 7-14',
              description: 'Dive deep into structural building, libraries, system scaling, and framework components.',
              skillsToLearn: ['Performance profiling', 'Automated unit/e2e testing frameworks', 'State containers'],
              recommendedResources: [
                { title: 'High-Performance Systems Design Guide', type: 'article', url: '#' },
                { title: 'Modern State Controllers & Caches', type: 'course', url: '#' }
              ],
              actionItems: [
                'Deconstruct a complex app layout and re-architect it',
                'Write comprehensive unit test suites aiming for 85% coverage',
                'Perform latency bottlenecks profiling under high loads'
              ]
            },
            {
              phaseTitle: 'Phase 3: Production Engineering, Devops & Final Placement',
              duration: 'Weeks 15-20',
              description: 'Containerization, secure environment management, CI/CD pipeline integration, and mock prep.',
              skillsToLearn: ['Container design (Docker)', 'Holographic system architectures', 'Production logs auditing'],
              recommendedResources: [
                { title: 'Fullstack Microservices Masterclass', type: 'course', url: '#' }
              ],
              actionItems: [
                'Package your capstone project using multi-stage container files',
                'Configure automated deployment checks on code merges',
                'Conduct 3 complete mock interviews using the CareerAI Interview room'
              ]
            }
          ]
        };
        setRoadmap(fallback);
      }, 1000);
    } finally {
      setLoading(false);
    }
  };

  const toggleAction = (phaseIdx: number, actionIdx: number) => {
    const key = `${phaseIdx}-${actionIdx}`;
    setCheckedActions(prev => ({
      ...prev,
      [key]: !prev[key]
    }));
  };

  const getCompletedCount = () => {
    if (!roadmap) return 0;
    let count = 0;
    roadmap.phases.forEach((_, pIdx) => {
      _.actionItems.forEach((_, aIdx) => {
        if (checkedActions[`${pIdx}-${aIdx}`]) count++;
      });
    });
    return count;
  };

  const getTotalActions = () => {
    if (!roadmap) return 0;
    let total = 0;
    roadmap.phases.forEach(p => {
      total += p.actionItems.length;
    });
    return total;
  };

  const completionPercent = roadmap && getTotalActions() > 0 
    ? Math.round((getCompletedCount() / getTotalActions()) * 100) 
    : 0;

  return (
    <div className="space-y-6">
      {/* Selection Control Panel */}
      <div className="p-6 bg-white rounded-2xl border border-slate-100 shadow-sm space-y-4">
        <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2">
          <Compass className="w-5 h-5 text-indigo-500" />
          <span>Tailor Your Career Roadmap Engine</span>
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="space-y-1">
            <label htmlFor="target-role-select" className="text-xs font-semibold text-slate-500">Target Career Goal</label>
            <input
              id="target-role-select"
              type="text"
              value={targetRole}
              onChange={(e) => setTargetRole(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 focus:ring-2 focus:ring-indigo-100 focus:border-indigo-500 outline-none text-sm text-slate-700 bg-slate-50/50"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="experience-select" className="text-xs font-semibold text-slate-500">Experience Base</label>
            <select
              id="experience-select"
              value={experience}
              onChange={(e) => setExperience(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 focus:ring-2 focus:ring-indigo-100 focus:border-indigo-500 outline-none text-sm text-slate-700 bg-slate-50/50 cursor-pointer"
            >
              <option value="Beginner">Beginner (Zero Knowledge)</option>
              <option value="Intermediate">Intermediate (Basic Foundations)</option>
              <option value="Advanced">Advanced (Up-skilling / Pivoting)</option>
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor="add-skill-input" className="text-xs font-semibold text-slate-500">Add Pre-Existing Skill</label>
            <div className="flex gap-2">
              <input
                id="add-skill-input"
                type="text"
                placeholder="Python, React..."
                value={newSkill}
                onChange={(e) => setNewSkill(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleAddSkill()}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 focus:ring-2 focus:ring-indigo-100 focus:border-indigo-500 outline-none text-sm text-slate-700 bg-slate-50/50"
              />
              <button
                onClick={handleAddSkill}
                className="px-3 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-600 transition-colors cursor-pointer"
              >
                <PlusCircle className="w-5 h-5" />
              </button>
            </div>
          </div>
        </div>

        {/* Current Skills Tags */}
        {skills.length > 0 && (
          <div className="space-y-1 pt-2">
            <span className="text-xs font-semibold text-slate-500">Your Declared Competencies:</span>
            <div className="flex flex-wrap gap-1.5 pt-1">
              {skills.map((skill, index) => (
                <span
                  key={index}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 text-xs font-medium border border-indigo-100"
                >
                  {skill}
                  <button
                    onClick={() => handleRemoveSkill(index)}
                    className="text-indigo-400 hover:text-indigo-600 focus:outline-none"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </span>
              ))}
            </div>
          </div>
        )}

        <button
          onClick={handleGenerateRoadmap}
          disabled={loading}
          className="w-full mt-2 flex items-center justify-center gap-2 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-sm transition-all shadow-md shadow-indigo-600/10 cursor-pointer disabled:opacity-50"
        >
          {loading ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Analyzing Market Triggers & Mapping Path...</span>
            </>
          ) : (
            <>
              <Compass className="w-4 h-4" />
              <span>Generate AI Pathway Now</span>
            </>
          )}
        </button>
      </div>

      {error && (
        <div className="p-3 bg-indigo-50 border border-indigo-100 text-indigo-700 rounded-xl text-xs font-medium text-center">
          {error}
        </div>
      )}

      {/* Roadmap Output */}
      {roadmap && (
        <div className="space-y-6">
          {/* Header Card */}
          <div className="p-6 bg-slate-900 text-white rounded-2xl shadow-md border border-slate-800 space-y-3 relative overflow-hidden">
            <div className="absolute right-0 top-0 w-32 h-32 bg-indigo-600/20 blur-2xl rounded-full" />
            <div className="absolute left-1/3 bottom-0 w-24 h-24 bg-emerald-600/10 blur-2xl rounded-full" />

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 relative z-10">
              <div className="space-y-1">
                <span className="text-xs uppercase tracking-wider font-extrabold text-emerald-400">Personalized Blueprint</span>
                <h4 className="text-2xl font-black">{roadmap.role} Master Road</h4>
              </div>
              <div className="flex gap-4">
                <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/5 border border-white/10 text-xs font-semibold">
                  <Calendar className="w-4 h-4 text-emerald-400" />
                  <span>{roadmap.estimatedTime}</span>
                </div>
                <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/5 border border-white/10 text-xs font-semibold">
                  <Award className="w-4 h-4 text-indigo-400" />
                  <span>{roadmap.difficulty}</span>
                </div>
              </div>
            </div>
            <p className="text-slate-300 text-sm max-w-2xl relative z-10 leading-relaxed">
              {roadmap.overview}
            </p>

            {/* Dynamic Progress Slider */}
            {getTotalActions() > 0 && (
              <div className="pt-4 border-t border-white/5 space-y-2 relative z-10">
                <div className="flex justify-between items-center text-xs">
                  <span className="text-slate-400 font-medium">Core Milestone Checklist Progress</span>
                  <span className="text-emerald-400 font-bold">{completionPercent}% Complete</span>
                </div>
                <div className="w-full bg-white/10 h-2 rounded-full overflow-hidden">
                  <div 
                    className="bg-emerald-400 h-full transition-all duration-500 rounded-full"
                    style={{ width: `${completionPercent}%` }}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Timeline Phases */}
          <div className="space-y-6 relative pl-4 sm:pl-6 border-l border-slate-100">
            {roadmap.phases.map((phase, pIdx) => (
              <div key={pIdx} className="relative space-y-3">
                {/* Visual Timeline Node */}
                <div className="absolute -left-[27px] sm:-left-[35px] top-1 flex items-center justify-center w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-white border-2 border-indigo-500 shadow-sm text-indigo-600 font-extrabold text-xs">
                  {pIdx + 1}
                </div>

                <div className="p-6 bg-white rounded-2xl border border-slate-100 shadow-sm space-y-4">
                  {/* Phase Title Area */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-50 pb-3">
                    <h5 className="font-extrabold text-slate-800 text-base flex items-center gap-2">
                      <span>{phase.phaseTitle}</span>
                    </h5>
                    <span className="inline-block px-2.5 py-0.5 rounded-lg bg-emerald-50 text-emerald-700 text-xs font-extrabold uppercase shrink-0 self-start sm:self-center">
                      {phase.duration}
                    </span>
                  </div>

                  <p className="text-slate-500 text-sm leading-relaxed">{phase.description}</p>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                    {/* Skills Area */}
                    <div className="space-y-2">
                      <h6 className="text-xs uppercase font-extrabold tracking-wider text-slate-400 flex items-center gap-1">
                        <Award className="w-3.5 h-3.5 text-indigo-500" />
                        <span>Competencies Targeted</span>
                      </h6>
                      <div className="flex flex-wrap gap-1.5">
                        {phase.skillsToLearn.map((s, idx) => (
                          <span
                            key={idx}
                            className="px-2 py-0.5 rounded-md bg-slate-50 text-slate-600 text-xs font-medium border border-slate-100"
                          >
                            {s}
                          </span>
                        ))}
                      </div>
                    </div>

                    {/* Resources Area */}
                    <div className="space-y-2">
                      <h6 className="text-xs uppercase font-extrabold tracking-wider text-slate-400 flex items-center gap-1">
                        <BookOpen className="w-3.5 h-3.5 text-indigo-500" />
                        <span>Recommended Pipeline</span>
                      </h6>
                      <ul className="space-y-1.5">
                        {phase.recommendedResources.map((res, idx) => (
                          <li key={idx} className="flex items-center gap-2 text-xs font-semibold text-slate-600">
                            {res.type === 'course' ? (
                              <PlayCircle className="w-4 h-4 text-indigo-500 shrink-0" />
                            ) : (
                              <BookOpen className="w-4 h-4 text-indigo-500 shrink-0" />
                            )}
                            <a
                              href={res.url || '#'}
                              className="hover:text-indigo-600 transition-colors flex items-center gap-1"
                            >
                              <span>{res.title}</span>
                              <ExternalLink className="w-3 h-3 text-slate-400" />
                            </a>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  {/* Checklist Section */}
                  <div className="space-y-2.5 pt-3 border-t border-slate-50">
                    <h6 className="text-xs uppercase font-extrabold tracking-wider text-slate-400 flex items-center gap-1">
                      <CheckSquare className="w-3.5 h-3.5 text-indigo-500" />
                      <span>Phase Tasks Checklist</span>
                    </h6>
                    <div className="grid grid-cols-1 gap-2">
                      {phase.actionItems.map((item, aIdx) => {
                        const checkedKey = `${pIdx}-${aIdx}`;
                        const isChecked = !!checkedActions[checkedKey];
                        return (
                          <button
                            key={aIdx}
                            onClick={() => toggleAction(pIdx, aIdx)}
                            className={`flex items-start gap-3 p-2.5 rounded-xl border text-left text-xs font-semibold transition-all cursor-pointer ${
                              isChecked
                                ? 'bg-emerald-50/50 border-emerald-100 text-slate-500 line-through decoration-slate-300'
                                : 'bg-slate-50/20 border-slate-100 text-slate-700 hover:bg-slate-50/50'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => {}} // Controlled by button click
                              className="mt-0.5 accent-emerald-500 pointer-events-none shrink-0"
                            />
                            <span>{item}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
