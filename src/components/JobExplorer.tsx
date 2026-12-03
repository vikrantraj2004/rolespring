import { useState, useMemo, FormEvent } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { JobMatch } from '../types';
import { 
  Compass, 
  Sparkles, 
  Building, 
  MapPin, 
  DollarSign, 
  CheckCircle2, 
  ChevronRight, 
  TrendingUp, 
  Info, 
  Search, 
  Filter, 
  Briefcase, 
  Plus, 
  X,
  PlusCircle,
  HelpCircle,
  Zap
} from 'lucide-react';

const STATIC_JOBS: JobMatch[] = [
  {
    id: 'job-1',
    title: 'Junior AI Platform Engineer',
    company: 'Anshu AI Research Labs',
    matchPercentage: 92,
    salaryRange: '$95,000 - $120,000',
    requiredSkills: ['Python', 'React', 'TypeScript', 'Machine Learning', 'TensorFlow'],
    missingSkills: ['TensorFlow'],
    location: 'Remote, SF',
    description: 'Help scale front-end developer dashboards and integrate heavy machine learning endpoints with Next.js structures.',
  },
  {
    id: 'job-2',
    title: 'Full-Stack Developer',
    company: 'Nexus Software Systems',
    matchPercentage: 85,
    salaryRange: '$85,000 - $105,000',
    requiredSkills: ['React', 'TypeScript', 'Node.js', 'PostgreSQL', 'Docker', 'AWS'],
    missingSkills: ['Node.js', 'PostgreSQL', 'Docker'],
    location: 'Austin, TX (Hybrid)',
    description: 'Build fast consumer facing portals, configure automated CI/CD pipelines, and secure relational database states.',
  },
  {
    id: 'job-3',
    title: 'AI Product Manager Specialist',
    company: 'Synthetica Platforms',
    matchPercentage: 64,
    salaryRange: '$110,000 - $140,000',
    requiredSkills: ['Product Strategy', 'Python', 'A/B Testing', 'LLM Prompt Engineering', 'Agile Workflows'],
    missingSkills: ['Product Strategy', 'A/B Testing', 'LLM Prompt Engineering'],
    location: 'Remote',
    description: 'Lead discovery iterations of new conversational widgets, mapping product milestones against tech capacities.',
  },
  {
    id: 'job-4',
    title: 'Senior Solutions Architect',
    company: 'CloudFlow Solutions',
    matchPercentage: 50,
    salaryRange: '$135,000 - $165,000',
    requiredSkills: ['Kubernetes', 'Go', 'AWS', 'System Architecture', 'TypeScript', 'Docker'],
    missingSkills: ['Kubernetes', 'Go', 'System Architecture'],
    location: 'San Jose, CA',
    description: 'Lead system scaling blueprints for global high-traffic fintech backends, ensuring modular compliance standards.',
  }
];

interface JobExplorerProps {
  userSkills: string[];
  userTargetRole: string;
  onAddSkills: (newSkills: string[]) => void;
}

export default function JobExplorer({ userSkills, userTargetRole, onAddSkills }: JobExplorerProps) {
  const [customJobs, setCustomJobs] = useState<JobMatch[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterLocation, setFilterLocation] = useState<'All' | 'Remote' | 'Hybrid' | 'On-site'>('All');
  
  // Custom job entry form states
  const [isAddingJob, setIsAddingJob] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newCompany, setNewCompany] = useState('');
  const [newSalary, setNewSalary] = useState('$90,000 - $125,000');
  const [newLocation, setNewLocation] = useState('Remote');
  const [newSkillsStr, setNewSkillsStr] = useState('React, TypeScript, Redux');
  const [newDesc, setNewDesc] = useState('');
  
  const [bridgeSuccess, setBridgeSuccess] = useState(false);
  const [lastBridgedSkills, setLastBridgedSkills] = useState<string[]>([]);

  // Combine static and custom jobs
  const allJobs = useMemo(() => {
    return [...STATIC_JOBS, ...customJobs];
  }, [customJobs]);

  // Dynamically calculate match percentage and missing skills based on active userSkills
  const processedJobs = useMemo(() => {
    return allJobs.map(job => {
      const lowerUserSkills = userSkills.map(s => s.toLowerCase());
      const missing = job.requiredSkills.filter(
        reqSkill => !lowerUserSkills.includes(reqSkill.toLowerCase())
      );
      const matchedCount = job.requiredSkills.length - missing.length;
      const pct = job.requiredSkills.length > 0 
        ? Math.round((matchedCount / job.requiredSkills.length) * 100) 
        : 100;

      return {
        ...job,
        missingSkills: missing,
        matchPercentage: pct
      };
    });
  }, [allJobs, userSkills]);

  // Filter jobs based on search query and location
  const filteredJobs = useMemo(() => {
    return processedJobs.filter(job => {
      const query = searchQuery.toLowerCase();
      const matchesSearch = 
        job.title.toLowerCase().includes(query) ||
        job.company.toLowerCase().includes(query) ||
        job.requiredSkills.some(s => s.toLowerCase().includes(query)) ||
        job.description.toLowerCase().includes(query);

      const matchesLocation = 
        filterLocation === 'All' ||
        (filterLocation === 'Remote' && job.location.toLowerCase().includes('remote')) ||
        (filterLocation === 'Hybrid' && job.location.toLowerCase().includes('hybrid')) ||
        (filterLocation === 'On-site' && !job.location.toLowerCase().includes('remote') && !job.location.toLowerCase().includes('hybrid'));

      return matchesSearch && matchesLocation;
    });
  }, [processedJobs, searchQuery, filterLocation]);

  const [selectedJobId, setSelectedJobId] = useState<string>(STATIC_JOBS[0].id);

  const selectedJob = useMemo(() => {
    return filteredJobs.find(j => j.id === selectedJobId) || filteredJobs[0] || null;
  }, [filteredJobs, selectedJobId]);

  const handleCreateCustomJob = (e: FormEvent) => {
    e.preventDefault();
    if (!newTitle || !newCompany) return;

    const parsedSkills = newSkillsStr
      .split(',')
      .map(s => s.trim())
      .filter(s => s.length > 0);

    const newJob: JobMatch = {
      id: `custom-${Date.now()}`,
      title: newTitle,
      company: newCompany,
      salaryRange: newSalary,
      location: newLocation,
      requiredSkills: parsedSkills,
      missingSkills: [], // Will be computed on-the-fly
      matchPercentage: 0, // Will be computed on-the-fly
      description: newDesc || `Dynamic custom job description analyzed for fitment against ${userTargetRole} competencies.`,
    };

    setCustomJobs(prev => [newJob, ...prev]);
    setSelectedJobId(newJob.id);
    setIsAddingJob(false);
    
    // Reset fields
    setNewTitle('');
    setNewCompany('');
    setNewDesc('');
    setNewSkillsStr('React, TypeScript, Redux');
  };

  const handleBridgeGaps = (missing: string[]) => {
    setLastBridgedSkills(missing); // capture before userSkills updates and missingSkills recomputes to []
    onAddSkills(missing);
    setBridgeSuccess(true);
    setTimeout(() => {
      setBridgeSuccess(false);
    }, 3000);
  };

  return (
    <div className="space-y-6">
      {/* Visual market analytics */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="p-5 bg-gradient-to-br from-indigo-50 to-indigo-100 rounded-2xl border border-indigo-200 shadow-sm flex items-start gap-4">
          <div className="p-3 bg-indigo-600 text-white rounded-xl">
            <TrendingUp className="w-5 h-5" />
          </div>
          <div>
            <h4 className="text-xs font-extrabold text-indigo-950 uppercase tracking-wide">Industry Growth Rate</h4>
            <span className="text-2xl font-black text-indigo-700">+28.4%</span>
            <p className="text-[10px] text-slate-500 font-semibold mt-1 uppercase tracking-wider">AI Integration Roles (2026 Index)</p>
          </div>
        </div>

        <div className="p-5 bg-gradient-to-br from-emerald-50 to-emerald-100 rounded-2xl border border-emerald-200 shadow-sm flex items-start gap-4">
          <div className="p-3 bg-emerald-600 text-white rounded-xl">
            <Sparkles className="w-5 h-5 animate-pulse" />
          </div>
          <div>
            <h4 className="text-xs font-extrabold text-emerald-950 uppercase tracking-wide">AI Competency Fit</h4>
            <span className="text-2xl font-black text-emerald-700">Excellent</span>
            <p className="text-[10px] text-slate-500 font-semibold mt-1 uppercase tracking-wider">Top 15% of active applicants</p>
          </div>
        </div>

        <div className="p-5 bg-gradient-to-br from-purple-50 to-purple-100 rounded-2xl border border-purple-200 shadow-sm flex items-start gap-4">
          <div className="p-3 bg-purple-600 text-white rounded-xl">
            <Briefcase className="w-5 h-5" />
          </div>
          <div>
            <h4 className="text-xs font-extrabold text-purple-950 uppercase tracking-wide">Your Target Profile</h4>
            <span className="text-sm font-black text-purple-700 block truncate mt-1">{userTargetRole}</span>
            <p className="text-[10px] text-slate-500 font-semibold uppercase tracking-wider">{userSkills.length} Verified Competencies</p>
          </div>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="p-4 bg-white rounded-2xl border border-slate-100 shadow-sm flex flex-col md:flex-row gap-3 items-center justify-between">
        <div className="relative w-full md:max-w-md">
          <Search className="absolute left-3 top-3 w-4 h-4 text-slate-400" />
          <input
            type="text"
            placeholder="Search roles, companies, or key skills..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-10 pr-4 py-2 text-xs rounded-xl border border-slate-200 focus:ring-2 focus:ring-indigo-100 focus:border-indigo-500 outline-none text-slate-800 bg-slate-50/50"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full md:w-auto justify-end">
          <div className="flex bg-slate-100 p-1 rounded-xl">
            {(['All', 'Remote', 'Hybrid'] as const).map((loc) => (
              <button
                key={loc}
                onClick={() => setFilterLocation(loc)}
                className={`px-3 py-1 text-[10px] font-bold rounded-lg cursor-pointer transition-all ${
                  filterLocation === loc 
                    ? 'bg-white text-slate-800 shadow-sm' 
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {loc}
              </button>
            ))}
          </div>

          <button
            onClick={() => setIsAddingJob(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-[10px] font-extrabold uppercase tracking-wide cursor-pointer shadow-sm shadow-indigo-600/10 active:scale-95 transition-all"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Target Job</span>
          </button>
        </div>
      </div>

      {/* Adding custom job modal form */}
      <AnimatePresence>
        {isAddingJob && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="p-6 bg-white border border-indigo-100 rounded-3xl shadow-lg shadow-indigo-600/5 overflow-hidden"
          >
            <div className="flex justify-between items-center border-b border-slate-100 pb-3 mb-4">
              <h4 className="text-sm font-extrabold text-indigo-950 uppercase tracking-wider flex items-center gap-2">
                <Briefcase className="w-4 h-4 text-indigo-500" />
                <span>Custom Target Job Analysis Setup</span>
              </h4>
              <button 
                onClick={() => setIsAddingJob(false)}
                className="p-1 rounded-lg hover:bg-slate-100 text-slate-400"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateCustomJob} className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1">
                <label className="text-[10px] font-extrabold uppercase tracking-wide text-slate-500">Job Title</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Senior Frontend Developer"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 outline-none text-xs bg-slate-50/50"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[10px] font-extrabold uppercase tracking-wide text-slate-500">Company Name</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. OpenAI Inc"
                  value={newCompany}
                  onChange={(e) => setNewCompany(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 outline-none text-xs bg-slate-50/50"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[10px] font-extrabold uppercase tracking-wide text-slate-500">Salary Range Estimate</label>
                <input
                  type="text"
                  placeholder="e.g. $120,000 - $150,000"
                  value={newSalary}
                  onChange={(e) => setNewSalary(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 outline-none text-xs bg-slate-50/50"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[10px] font-extrabold uppercase tracking-wide text-slate-500">Location / Mode</label>
                <input
                  type="text"
                  placeholder="e.g. San Francisco (Hybrid)"
                  value={newLocation}
                  onChange={(e) => setNewLocation(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 outline-none text-xs bg-slate-50/50"
                />
              </div>

              <div className="space-y-1 md:col-span-2">
                <label className="text-[10px] font-extrabold uppercase tracking-wide text-slate-500">Required Skills (Comma separated)</label>
                <input
                  type="text"
                  required
                  placeholder="React, TypeScript, Python, Tailwind, Docker"
                  value={newSkillsStr}
                  onChange={(e) => setNewSkillsStr(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 outline-none text-xs bg-slate-50/50 font-mono"
                />
                <span className="text-[9px] text-indigo-500 block leading-tight">These skills will be matched against your current competencies dynamically!</span>
              </div>

              <div className="space-y-1 md:col-span-2">
                <label className="text-[10px] font-extrabold uppercase tracking-wide text-slate-500">Job Description Snippet</label>
                <textarea
                  rows={2}
                  placeholder="Paste core responsibilities..."
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  className="w-full p-3 rounded-xl border border-slate-200 outline-none text-xs bg-slate-50/50"
                />
              </div>

              <div className="md:col-span-2 flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsAddingJob(false)}
                  className="px-4 py-2 border border-slate-200 hover:bg-slate-50 text-slate-600 rounded-xl text-xs font-bold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold cursor-pointer"
                >
                  Analyze Fitment
                </button>
              </div>
            </form>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left column - job listings */}
        <div className="lg:col-span-5 space-y-3">
          <h4 className="text-xs uppercase font-extrabold tracking-wider text-slate-400">Target Industry Job Matches</h4>
          
          <div className="space-y-2 max-h-[500px] overflow-y-auto pr-1">
            {filteredJobs.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400 bg-white border border-slate-100 rounded-2xl">
                No matching target job listings found for "{searchQuery}". Try adding a custom target job above!
              </div>
            ) : (
              filteredJobs.map((job) => {
                const isSelected = selectedJob?.id === job.id;
                return (
                  <button
                    key={job.id}
                    onClick={() => setSelectedJobId(job.id)}
                    className={`w-full p-4 rounded-2xl border text-left transition-all cursor-pointer block ${
                      isSelected
                        ? 'bg-white border-indigo-500 shadow-md shadow-indigo-500/5'
                        : 'bg-white/60 border-slate-100 hover:bg-white'
                    }`}
                  >
                    <div className="flex justify-between items-start gap-2">
                      <h5 className="font-extrabold text-slate-800 text-sm truncate leading-tight">{job.title}</h5>
                      <span className={`text-[10px] font-black px-2 py-0.5 rounded-md shrink-0 ${
                        job.matchPercentage >= 80 
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-100'
                          : job.matchPercentage >= 50
                          ? 'bg-amber-50 text-amber-700 border border-amber-100'
                          : 'bg-rose-50 text-rose-700 border border-rose-100'
                      }`}>
                        {job.matchPercentage}% Match
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 text-xs text-slate-500 mt-1 font-semibold">
                      <Building className="w-3.5 h-3.5 text-slate-400" />
                      <span className="truncate">{job.company}</span>
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-slate-400 mt-3 border-t border-slate-100/50 pt-2 font-semibold">
                      <div className="flex items-center gap-1 overflow-hidden max-w-[150px]">
                        <MapPin className="w-3 h-3 shrink-0 text-slate-400" />
                        <span className="truncate">{job.location}</span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <DollarSign className="w-3 h-3 text-emerald-500" />
                        <span>{job.salaryRange}</span>
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right column - job details */}
        <div className="lg:col-span-7">
          {selectedJob ? (
            <div className="p-6 bg-white border border-slate-100 rounded-2xl shadow-sm space-y-4">
              <div className="border-b border-slate-50 pb-4 space-y-1">
                <span className="text-[10px] font-bold text-indigo-600 bg-indigo-50 border border-indigo-100 px-2 py-0.5 rounded-lg uppercase tracking-wider">Active Listing Fitment</span>
                <h4 className="text-xl font-extrabold text-slate-800">{selectedJob.title}</h4>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 font-semibold">
                  <span className="flex items-center gap-1">
                    <Building className="w-3.5 h-3.5 text-slate-400" />
                    {selectedJob.company}
                  </span>
                  <span className="flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-slate-400" />
                    {selectedJob.location}
                  </span>
                  <span className="flex items-center gap-1">
                    <DollarSign className="w-3.5 h-3.5 text-emerald-500" />
                    {selectedJob.salaryRange}
                  </span>
                </div>
              </div>

              {/* Description */}
              <div className="space-y-1.5">
                <span className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider block">Position Description</span>
                <p className="text-xs text-slate-600 leading-relaxed font-medium">{selectedJob.description}</p>
              </div>

              {/* Skill gap analysis */}
              <div className="space-y-3 pt-2">
                <span className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider block">Skill Gap Diagnostics</span>
                
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {/* Matching skills */}
                  <div className="p-3 bg-emerald-50/40 rounded-xl border border-emerald-100/50 space-y-2">
                    <span className="text-[10px] font-extrabold text-emerald-700 uppercase tracking-wider block">Matched Competencies</span>
                    <div className="flex flex-wrap gap-1">
                      {selectedJob.requiredSkills.filter(s => !selectedJob.missingSkills.includes(s)).length === 0 ? (
                        <span className="text-[11px] text-slate-400 font-semibold italic">No direct matches. Add skills in Roadmap!</span>
                      ) : (
                        selectedJob.requiredSkills.filter(s => !selectedJob.missingSkills.includes(s)).map((skill, i) => (
                          <span key={i} className="px-2 py-0.5 bg-emerald-50 text-emerald-800 rounded-md text-[10px] font-bold border border-emerald-100">
                            {skill}
                          </span>
                        ))
                      )}
                    </div>
                  </div>

                  {/* Missing skills */}
                  <div className="p-3 bg-amber-50/40 rounded-xl border border-amber-100/50 space-y-2">
                    <span className="text-[10px] font-extrabold text-amber-700 uppercase tracking-wider block">Skills Gap</span>
                    <div className="flex flex-wrap gap-1">
                      {selectedJob.missingSkills.length === 0 ? (
                        <span className="text-[10px] font-bold text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-100">
                          Perfect Profile Score!
                        </span>
                      ) : (
                        selectedJob.missingSkills.map((skill, i) => (
                          <span key={i} className="px-2 py-0.5 bg-amber-50 text-amber-800 rounded-md text-[10px] font-bold border border-amber-100">
                            {skill}
                          </span>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Action */}
              {selectedJob.missingSkills.length > 0 ? (
                <div className="p-3 bg-slate-50 border border-slate-100 rounded-xl flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2 text-slate-600 font-semibold text-center sm:text-left">
                    <Info className="w-4 h-4 text-indigo-500 shrink-0" />
                    <span>Fill these gaps by adding them to your custom AI Roadmap.</span>
                  </div>
                  <button
                    onClick={() => handleBridgeGaps(selectedJob.missingSkills)}
                    className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-[10px] font-bold shrink-0 cursor-pointer shadow-sm shadow-indigo-600/10 active:scale-95 transition-all"
                  >
                    Bridge Gap Now
                  </button>
                </div>
              ) : (
                <div className="p-4 bg-emerald-50/40 border border-emerald-100/60 rounded-xl flex items-center gap-3 text-xs">
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                  <div className="text-emerald-950 font-semibold">
                    You have all required skills for this job! Your application will register high ATS compatibility.
                  </div>
                </div>
              )}

              <AnimatePresence>
                {bridgeSuccess && (
                  <motion.div
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    className="p-3 bg-indigo-50 text-indigo-700 border border-indigo-100 rounded-xl text-xs font-semibold text-center"
                  >
                    Successfully bridged skills! Added {lastBridgedSkills.join(', ')} to your core curriculum profile. Check your Career Roadmap and dynamic metrics!
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          ) : (
            <div className="h-48 border-2 border-dashed border-slate-200 rounded-2xl flex items-center justify-center text-xs text-slate-400">
              Select a position to analyze skill matches.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
