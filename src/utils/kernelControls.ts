export function kernelControlState(status: string, working: boolean, saveStatus: "saved" | "saving" | "error", executionAvailable = true) {
  const transitional = ["busy", "starting", "restarting"].includes(status);
  return {
    runDisabled: !executionAvailable || working || saveStatus === "saving" || transitional,
    restartDisabled: !executionAvailable || working || transitional,
    interruptDisabled: working || !transitional,
    shutdownDisabled: working || status === "stopped",
  };
}
