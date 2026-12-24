import type { ServiceStatus } from "../../../shared/types";

import styles from "./ServiceControl.module.css";

type ServiceControlProps = {
  status: ServiceStatus;
  disabled: boolean;
  onStart: () => void;
  onStop: () => void;
};

export function ServiceControl({ status, disabled, onStart, onStop }: ServiceControlProps) {
  const isExternal = status.state === "available" && status.managed === false;
  const isOn = status.state === "available" || status.state === "starting";
  const description: Record<ServiceStatus["state"], string> = {
    available: "Ollama is running. Select to stop it.",
    starting: "Ollama is starting.",
    stopped: "Ollama is stopped. Select to start it.",
    unavailable: "Ollama is unavailable. Select to try again.",
  };
  const label = isExternal
    ? "Ollama is running externally. Manage it from where it was started."
    : description[status.state];

  return (
    <button
      type="button"
      className={`${styles.switch} ${styles[status.state]}${isExternal ? ` ${styles.external}` : ""}`}
      role="switch"
      aria-checked={isOn}
      aria-label={label}
      title={label}
      disabled={disabled || status.state === "starting" || isExternal}
      onClick={isExternal ? undefined : isOn ? onStop : onStart}
    >
      <span className={styles.label}>Ollama</span>
      <span className={styles.thumb} aria-hidden="true" />
    </button>
  );
}
