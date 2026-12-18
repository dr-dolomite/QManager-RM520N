"use client";

import { useCallback, useRef, useState } from "react";
import { OnboardingShell, TOTAL_STEPS } from "./onboarding-shell";
import { StepWelcome } from "./steps/step-welcome";
import { StepPassword } from "./steps/step-password";
import { StepNetworkMode } from "./steps/step-network-mode";
import { StepConnection } from "./steps/step-connection";
import { StepBandLocking } from "./steps/step-band-locking";
import { StepWebPort } from "./steps/step-web-port";
import { StepDone } from "./steps/step-done";
import type { PendingMove } from "@/lib/web-port";

// Runs first-time onboarding: holds the step index and the setup code, and calls the submit fn
// the current step registered when the shell's Continue is pressed. Only the password step is required.

type AsyncVoidFn = () => Promise<void>;
type SyncVoidFn = () => void;

interface OnboardingWizardProps {
  // The one-time code from the installer link, held here so Back and Continue keep it.
  setupCodeRequired: boolean;
  setupCode: string;
  onSetupCodeChange: (code: string) => void;
}

export function OnboardingWizard({ setupCodeRequired, setupCode, onSetupCodeChange }: OnboardingWizardProps) {
  const [currentStep, setCurrentStep] = useState(1);
  const [isLoading, setIsLoading] = useState(false);
  const [passwordValid, setPasswordValid] = useState(false);
  // Set by the web-port step when the server moves; Done opens the dashboard there.
  const [movedOrigin, setMovedOrigin] = useState<PendingMove | null>(null);

  const submitFnRef = useRef<AsyncVoidFn | SyncVoidFn | null>(null);
  const inFlightRef = useRef(false);

  // The ref is cleared only on a step change, so a failed submit can be retried.
  const advance = useCallback(() => {
    submitFnRef.current = null;
    setCurrentStep((s) => Math.min(s + 1, TOTAL_STEPS));
  }, []);

  const goBack = useCallback(() => {
    submitFnRef.current = null;
    setCurrentStep((s) => Math.max(s - 1, 1));
  }, []);

  const handleContinue = useCallback(async () => {
    if (inFlightRef.current) return;
    const fn = submitFnRef.current;
    if (!fn) {
      advance();
      return;
    }
    inFlightRef.current = true;
    try {
      await fn();
    } finally {
      inFlightRef.current = false;
    }
  }, [advance]);

  const registerSubmit = useCallback((fn: AsyncVoidFn | SyncVoidFn) => {
    submitFnRef.current = fn;
  }, []);

  return (
    <OnboardingShell
      currentStep={currentStep}
      onNext={currentStep === 1 ? advance : handleContinue}
      onBack={goBack}
      onSkip={currentStep >= 3 && currentStep <= 6 ? advance : undefined}
      isLoading={isLoading}
      continueDisabled={currentStep === 2 && !passwordValid}
    >
      {currentStep === 1 && <StepWelcome />}

      {currentStep === 2 && (
        <StepPassword
          onSuccess={advance}
          onLoadingChange={setIsLoading}
          onSubmitRef={registerSubmit}
          onValidityChange={setPasswordValid}
          setupCodeRequired={setupCodeRequired}
          setupCode={setupCode}
          onSetupCodeChange={onSetupCodeChange}
        />
      )}

      {currentStep === 3 && (
        <StepNetworkMode
          onSubmitRef={registerSubmit}
          onLoadingChange={setIsLoading}
          onSuccess={advance}
        />
      )}

      {currentStep === 4 && (
        <StepConnection
          onSubmitRef={registerSubmit}
          onLoadingChange={setIsLoading}
          onSuccess={advance}
        />
      )}

      {currentStep === 5 && (
        <StepBandLocking
          onSubmitRef={registerSubmit}
          onLoadingChange={setIsLoading}
          onSuccess={advance}
        />
      )}

      {currentStep === 6 && (
        <StepWebPort
          onSubmitRef={registerSubmit}
          onLoadingChange={setIsLoading}
          onSuccess={advance}
          onMove={setMovedOrigin}
        />
      )}

      {currentStep === 7 && <StepDone movedOrigin={movedOrigin} />}
    </OnboardingShell>
  );
}
