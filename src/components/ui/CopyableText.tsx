"use client";

import { useId, useRef } from "react";
import { CopyButton } from "./CopyButton";
import styles from "./CopyableText.module.css";

interface CopyableTextProps {
  text: string;
  displayText?: string;
  label?: string;
  monospace?: boolean;
}

export function CopyableText({
  text,
  displayText,
  label = "Copy",
  monospace = true,
}: CopyableTextProps) {
  const textRef = useRef<HTMLSpanElement>(null);
  const textId = useId();

  return (
    <span className={styles.container}>
      <span
        ref={textRef}
        id={textId}
        className={monospace ? styles.monospace : undefined}
      >
        {displayText || text}
      </span>
      <CopyButton text={text} label={label} targetRef={textRef} />
    </span>
  );
}