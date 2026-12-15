import { useMemo } from 'react';
import { isHtmlContent, sanitizeRichHtml } from '../lib/richText';

interface RichContentProps {
  html?: string | null;
  className?: string;
}

export function RichContent({ html, className = '' }: RichContentProps) {
  const value = (html || '').trim();
  const isHtml = useMemo(() => isHtmlContent(value), [value]);
  const safeHtml = useMemo(() => (isHtml ? sanitizeRichHtml(value) : ''), [isHtml, value]);

  if (!value) return null;

  if (!isHtml) {
    return <div className={`whitespace-pre-line break-words leading-relaxed ${className}`}>{value}</div>;
  }

  return <div className={`rich-content ${className}`} dangerouslySetInnerHTML={{ __html: safeHtml }} />;
}
