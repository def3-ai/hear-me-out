import { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Mic, FileText, Share2, X, ChevronRight, ChevronLeft } from "lucide-react";

const STEPS = [
  {
    icon: Mic,
    title: "Record Your Story",
    description:
      "Tap the Record button and simply speak. Tell a memory, a family story, or answer a daily prompt. We capture every word.",
    color: "bg-primary/10 text-primary",
    testId: "onboarding-step-record",
  },
  {
    icon: FileText,
    title: "AI Transcribes It",
    description:
      "Your recording is automatically transcribed and enriched with a title, summary, and timeline date — no typing needed.",
    color: "bg-secondary/10 text-secondary",
    testId: "onboarding-step-transcribe",
  },
  {
    icon: Share2,
    title: "Share Your Legacy",
    description:
      "Share individual stories with family members, build a memoir, or keep everything private. Your memories, your choice.",
    color: "bg-amber-500/10 text-amber-600",
    testId: "onboarding-step-share",
  },
];

function useOnboardingStatus() {
  return useQuery<{ completed: boolean }>({
    queryKey: ["/api/onboarding/status"],
    staleTime: 1000 * 60 * 5,
  });
}

export function useOnboarding() {
  const { data, isLoading } = useOnboardingStatus();
  return { completed: data?.completed ?? true, isLoading };
}

interface OnboardingTourProps {
  forceOpen?: boolean;
  onClose?: () => void;
}

export default function OnboardingTour({ forceOpen = false, onClose }: OnboardingTourProps) {
  const [step, setStep] = useState(0);
  const [visible, setVisible] = useState(false);
  const queryClient = useQueryClient();

  const { data: statusData, isLoading } = useOnboardingStatus();

  useEffect(() => {
    if (forceOpen) {
      setStep(0);
      setVisible(true);
      return;
    }
    if (!isLoading && statusData && !statusData.completed) {
      setVisible(true);
    }
  }, [isLoading, statusData, forceOpen]);

  const completeMutation = useMutation({
    mutationFn: async () => {
      await apiRequest("POST", "/api/onboarding/complete");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/onboarding/status"] });
    },
  });

  const handleClose = () => {
    setVisible(false);
    if (!forceOpen) {
      completeMutation.mutate();
    }
    onClose?.();
  };

  const handleFinish = () => {
    completeMutation.mutate();
    setVisible(false);
    onClose?.();
  };

  if (!visible) return null;

  const current = STEPS[step];
  const Icon = current.icon;
  const isLast = step === STEPS.length - 1;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm px-4"
      role="dialog"
      aria-modal="true"
      aria-label="Welcome tour"
      data-testid="onboarding-overlay"
    >
      <div className="relative bg-background rounded-2xl shadow-2xl w-full max-w-sm p-6 flex flex-col gap-5">
        <button
          onClick={handleClose}
          className="absolute top-4 right-4 text-muted-foreground hover:text-foreground transition-colors"
          aria-label="Skip tour"
          data-testid="button-skip-onboarding"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex justify-center gap-2 pt-1">
          {STEPS.map((_, i) => (
            <div
              key={i}
              className={`h-1.5 rounded-full transition-all duration-300 ${
                i === step ? "w-8 bg-primary" : "w-4 bg-muted"
              }`}
            />
          ))}
        </div>

        <div
          className={`w-16 h-16 rounded-2xl flex items-center justify-center mx-auto ${current.color}`}
          data-testid={current.testId}
        >
          <Icon className="w-8 h-8" />
        </div>

        <div className="text-center space-y-2">
          <h2 className="text-xl font-bold">{current.title}</h2>
          <p className="text-sm text-muted-foreground leading-relaxed">{current.description}</p>
        </div>

        <div className="flex items-center gap-3 pt-1">
          {step > 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setStep(step - 1)}
              data-testid="button-onboarding-back"
            >
              <ChevronLeft className="w-4 h-4 mr-1" />
              Back
            </Button>
          )}
          <div className="flex-1" />
          {isLast ? (
            <Button
              size="sm"
              onClick={handleFinish}
              disabled={completeMutation.isPending}
              data-testid="button-onboarding-finish"
            >
              Get Started
            </Button>
          ) : (
            <Button
              size="sm"
              onClick={() => setStep(step + 1)}
              data-testid="button-onboarding-next"
            >
              Next
              <ChevronRight className="w-4 h-4 ml-1" />
            </Button>
          )}
        </div>

        <p className="text-center text-xs text-muted-foreground">
          Step {step + 1} of {STEPS.length}
        </p>
      </div>
    </div>
  );
}
