import React from 'react';
import katex from 'katex';

interface MathProps {
  math: string;
  block?: boolean;
}

export const MathView: React.FC<MathProps> = ({ math, block = false }) => {
  try {
    const html = katex.renderToString(math.trim(), {
      displayMode: block,
      throwOnError: false,
    });
    return (
      <span
        className={block ? 'block my-3 overflow-x-auto text-center' : 'inline-block px-1'}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  } catch (err) {
    return (
      <span className="text-red-400 font-mono text-xs">
        {block ? `$$${math}$$` : `$${math}$`}
      </span>
    );
  }
};

/**
 * Parses markdown-like text containing inline ($...$) and block ($$...$$) math equations,
 * headers, lists, code, bold, italic.
 */
export const MarkdownWithMath: React.FC<{ content: string; className?: string }> = ({
  content,
  className = '',
}) => {
  if (!content) return null;

  // Split by double dollar block math first: $$...$$
  const blockParts = content.split(/(\$\$[\s\S]*?\$\$)/g);

  return (
    <div className={`prose dark:prose-invert max-w-none text-oled-text ${className}`}>
      {blockParts.map((blockPart, bIdx) => {
        if (blockPart.startsWith('$$') && blockPart.endsWith('$$') && blockPart.length >= 4) {
          const formula = blockPart.slice(2, -2);
          return <MathView key={bIdx} math={formula} block={true} />;
        }

        // Process lines in non-block section
        const lines = blockPart.split('\n');
        return (
          <React.Fragment key={bIdx}>
            {lines.map((line, lIdx) => {
              const trimmed = line.trim();

              // Empty line
              if (!trimmed) {
                return <div key={lIdx} className="h-3" />;
              }

              // Headings
              if (line.startsWith('### ')) {
                return (
                  <h3 key={lIdx} className="text-lg font-bold text-brand-300 mt-4 mb-2">
                    <InlineParser text={line.slice(4)} />
                  </h3>
                );
              }
              if (line.startsWith('## ')) {
                return (
                  <h2 key={lIdx} className="text-xl font-bold text-accent-300 mt-5 mb-2 border-b border-oled-border pb-1">
                    <InlineParser text={line.slice(3)} />
                  </h2>
                );
              }
              if (line.startsWith('# ')) {
                return (
                  <h1 key={lIdx} className="text-2xl font-extrabold text-white mt-6 mb-3">
                    <InlineParser text={line.slice(2)} />
                  </h1>
                );
              }

              // Divider
              if (trimmed === '---' || trimmed === '***') {
                return <hr key={lIdx} className="my-4 border-oled-border" />;
              }

              // Blockquotes
              if (line.startsWith('> ')) {
                return (
                  <blockquote
                    key={lIdx}
                    className="border-l-4 border-brand-500 pl-3 my-2 text-oled-muted italic bg-brand-500/5 py-1 rounded-r"
                  >
                    <InlineParser text={line.slice(2)} />
                  </blockquote>
                );
              }

              // Bullet points
              if (line.startsWith('- ') || line.startsWith('* ')) {
                return (
                  <div key={lIdx} className="flex items-start gap-2 my-1 pl-2">
                    <span className="text-brand-400 mt-1.5 h-1.5 w-1.5 rounded-full bg-brand-400 flex-shrink-0" />
                    <div>
                      <InlineParser text={line.slice(2)} />
                    </div>
                  </div>
                );
              }

              // Numbered list
              const numMatch = line.match(/^(\d+)\.\s+(.*)$/);
              if (numMatch) {
                return (
                  <div key={lIdx} className="flex items-start gap-2 my-1 pl-2">
                    <span className="text-brand-400 font-mono text-xs mt-0.5 font-bold flex-shrink-0">
                      {numMatch[1]}.
                    </span>
                    <div>
                      <InlineParser text={numMatch[2]} />
                    </div>
                  </div>
                );
              }

              // Regular paragraph
              return (
                <p key={lIdx} className="my-1.5 leading-relaxed text-sm text-zinc-300">
                  <InlineParser text={line} />
                </p>
              );
            })}
          </React.Fragment>
        );
      })}
    </div>
  );
};

const InlineParser: React.FC<{ text: string }> = ({ text }) => {
  // Matches inline math: $...$
  const parts = text.split(/(\$[^\$\n]+?\$)/g);

  return (
    <>
      {parts.map((part, idx) => {
        if (part.startsWith('$') && part.endsWith('$') && part.length >= 2) {
          return <MathView key={idx} math={part.slice(1, -1)} block={false} />;
        }

        // Parse formatting (bold, italic, code)
        return <FormattedText key={idx} text={part} />;
      })}
    </>
  );
};

const FormattedText: React.FC<{ text: string }> = ({ text }) => {
  // Simple bold and code tokens
  const tokenRegex = /(\*\*.*?\*\*|`.*?`)/g;
  const tokens = text.split(tokenRegex);

  return (
    <>
      {tokens.map((token, i) => {
        if (token.startsWith('**') && token.endsWith('**')) {
          return <strong key={i} className="font-semibold text-white">{token.slice(2, -2)}</strong>;
        }
        if (token.startsWith('`') && token.endsWith('`')) {
          return (
            <code key={i} className="px-1.5 py-0.5 rounded bg-zinc-800 text-brand-300 font-mono text-xs">
              {token.slice(1, -1)}
            </code>
          );
        }
        return <span key={i}>{token}</span>;
      })}
    </>
  );
};
