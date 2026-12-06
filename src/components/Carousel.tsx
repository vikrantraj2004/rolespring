import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { ChevronLeft, ChevronRight, Compass, ShieldAlert, Laptop, BarChart, Users, Sparkles } from 'lucide-react';

interface Slide {
  title: string;
  description: string;
  image: string;
  icon: any;
}

const slides: Slide[] = [
  {
    title: "AI-Powered Career Pathways",
    description: "Navigate your career trajectory with data-driven milestone roadmaps custom tailored to your profile.",
    image: "https://images.unsplash.com/photo-1516321318423-f06f85e504b3?auto=format&fit=crop&w=1200&q=80",
    icon: Compass,
  },
  {
    title: "Holographic Resume Analysis",
    description: "Instantly optimize your resume content to bypass ATS filters and align with direct job requirements.",
    image: "https://images.unsplash.com/photo-1507679799987-c73779587ccf?auto=format&fit=crop&w=1200&q=80",
    icon: ShieldAlert,
  },
  {
    title: "Real-time Mock Interviews",
    description: "Engage in conversational mock interview practice rooms and receive expert granular feedback on answers.",
    image: "https://images.unsplash.com/photo-1573497019940-1c28c88b4f3e?auto=format&fit=crop&w=1200&q=80",
    icon: Laptop,
  },
  {
    title: "Comprehensive Skill Analytics",
    description: "Analyze dynamic industry trends, map professional gaps, and discover perfect job matches.",
    image: "https://images.unsplash.com/photo-1460925895917-afdab827c52f?auto=format&fit=crop&w=1200&q=80",
    icon: BarChart,
  },
  {
    title: "Global Industry Mentorship",
    description: "Accelerate professional development with highly integrated guides, tips, and direct learning pipelines.",
    image: "https://images.unsplash.com/photo-1531482615713-2afd69097998?auto=format&fit=crop&w=1200&q=80",
    icon: Users,
  },
  {
    title: "Guaranteed Placement & Success",
    description: "Bridge the gap between training and landing high-impact offers in world-class companies.",
    image: "https://images.unsplash.com/photo-1522202176988-66273c2fd55f?auto=format&fit=crop&w=1200&q=80",
    icon: Sparkles,
  }
];

export default function Carousel() {
  const [index, setIndex] = useState(0);
  const [direction, setDirection] = useState(1); // 1 = right, -1 = left

  useEffect(() => {
    const timer = setInterval(() => {
      handleNext();
    }, 5000);
    return () => clearInterval(timer);
  }, [index]);

  const handlePrev = () => {
    setDirection(-1);
    setIndex((prev) => (prev === 0 ? slides.length - 1 : prev - 1));
  };

  const handleNext = () => {
    setDirection(1);
    setIndex((prev) => (prev === slides.length - 1 ? 0 : prev + 1));
  };

  const slideVariants = {
    enter: (dir: number) => ({
      x: dir > 0 ? 1000 : -1000,
      opacity: 0
    }),
    center: {
      x: 0,
      opacity: 1,
      transition: {
        x: { type: "spring" as const, stiffness: 300, damping: 30 },
        opacity: { duration: 0.4 }
      }
    },
    exit: (dir: number) => ({
      x: dir > 0 ? -1000 : 1000,
      opacity: 0,
      transition: {
        x: { type: "spring" as const, stiffness: 300, damping: 30 },
        opacity: { duration: 0.4 }
      }
    })
  };

  const IconComponent = slides[index].icon;

  return (
    <div id="career-carousel" className="relative flex flex-col justify-between h-full bg-slate-900/40 rounded-3xl overflow-hidden p-8 border border-white/10 backdrop-blur-sm shadow-xl min-h-[450px] lg:min-h-0">
      {/* Background Image Panel */}
      <div className="absolute inset-0 z-0">
        <AnimatePresence initial={false} custom={direction} mode="popLayout">
          <motion.img
            key={index}
            src={slides[index].image}
            alt={slides[index].title}
            custom={direction}
            variants={slideVariants}
            initial="enter"
            animate="center"
            exit="exit"
            className="w-full h-full object-cover opacity-25 filter brightness-[0.4]"
            referrerPolicy="no-referrer"
          />
        </AnimatePresence>
        <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-900/60 to-slate-950/20 z-0" />
      </div>

      {/* Slide Badge */}
      <div className="relative z-10 self-start">
        <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/10 backdrop-blur-md border border-white/10 text-emerald-400 text-xs font-semibold tracking-wider uppercase">
          <IconComponent className="w-4 h-4 animate-pulse text-emerald-400" />
          <span>Anshu CareerAI Core Modules</span>
        </div>
      </div>

      {/* Middle Text Area */}
      <div className="relative z-10 my-auto py-8">
        <AnimatePresence mode="wait">
          <motion.div
            key={index}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            transition={{ duration: 0.4 }}
            className="space-y-4"
          >
            <h3 className="text-3xl lg:text-4xl font-extrabold tracking-tight text-white leading-tight">
              {slides[index].title}
            </h3>
            <p className="text-slate-300 text-base lg:text-lg leading-relaxed max-w-xl">
              {slides[index].description}
            </p>
          </motion.div>
        </AnimatePresence>
      </div>

      {/* Footer Controls & Dots */}
      <div className="relative z-10 flex items-center justify-between mt-auto pt-6 border-t border-white/10">
        {/* Step Indicators */}
        <div className="flex gap-2">
          {slides.map((_, i) => (
            <button
              key={i}
              onClick={() => {
                setDirection(i > index ? 1 : -1);
                setIndex(i);
              }}
              className={`h-2 rounded-full transition-all duration-300 ${
                i === index ? 'w-8 bg-emerald-400' : 'w-2 bg-white/20 hover:bg-white/40'
              }`}
              aria-label={`Go to slide ${i + 1}`}
            />
          ))}
        </div>

        {/* Swipe Controls */}
        <div className="flex items-center gap-3">
          <button
            onClick={handlePrev}
            className="p-2 rounded-full bg-white/5 hover:bg-white/10 active:scale-95 text-white border border-white/10 transition-all cursor-pointer"
            aria-label="Previous slide"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <button
            onClick={handleNext}
            className="p-2 rounded-full bg-emerald-500/20 hover:bg-emerald-500/30 active:scale-95 text-emerald-300 border border-emerald-500/30 transition-all cursor-pointer"
            aria-label="Next slide"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        </div>
      </div>
    </div>
  );
}
