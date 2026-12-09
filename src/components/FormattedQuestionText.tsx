import React from 'react';
import { parseInlineFormattedRuns } from '../utils/questionInlineFormat';

interface FormattedQuestionTextProps {
  text: string;
  className?: string;
}

/**
 * Safely renders inline question formatting (`<u>`, `<b>`, `<i>`, `**...**`, `__...__`)
 * using typed React elements without ever using `dangerouslySetInnerHTML`.
 */
export const FormattedQuestionText: React.FC<FormattedQuestionTextProps> = ({
  text,
  className,
}) => {
  const runs = parseInlineFormattedRuns(text);
  if (runs.length === 0) return null;

  const content = runs.map((run, idx) => {
    let node: React.ReactNode = run.text;
    if (run.italic) {
      node = <em>{node}</em>;
    }
    if (run.bold) {
      node = <strong className="font-bold">{node}</strong>;
    }
    if (run.underline) {
      node = <u className="underline decoration-current underline-offset-2">{node}</u>;
    }
    return <React.Fragment key={idx}>{node}</React.Fragment>;
  });

  if (className) {
    return <span className={className}>{content}</span>;
  }
  return <>{content}</>;
};
