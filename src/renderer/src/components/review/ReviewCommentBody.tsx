import type { DiffSyntaxTheme } from '@shared/types';
import { AiMessageCodeBlock } from './AiMessageCodeBlock';
import { MermaidDiagram } from './MermaidDiagram';
import { EvidenceFileLink } from './EvidenceFileLink';
import { parseCodeReference, type CodeReference } from '@shared/codeReference';
import type { ComponentProps, ReactElement } from 'react';
import { createContext, memo, useContext, useMemo, useState } from 'react';
import ReactMarkdown, { defaultUrlTransform, type Components, type ExtraProps, type UrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { remarkGithubAlerts } from './remarkGithubAlerts';

import type { ReviewImageGallerySelection } from './ReviewImageGalleryDialog';
import { getReviewImages, resolveReviewImageMarkdown } from './reviewImages';

const REMARK_PLUGINS = [remarkGfm, remarkGithubAlerts];
const EMPTY_IMAGE_URLS: Record<string, string> = {};
const DATA_IMAGE_URL_PATTERN = /^data:image\/(?:png|jpeg|gif|webp|avif);base64,[A-Za-z0-9+/]+={0,2}$/u;

const transformCommentUrl: UrlTransform = (url, key, node) =>
  node.tagName === 'img' && key === 'src' && DATA_IMAGE_URL_PATTERN.test(url)
    ? url
    : defaultUrlTransform(url);

type ReviewImagePreviewContextValue = {
  aiMessageTheme?: DiffSyntaxTheme;
  imageLoading: 'eager' | 'lazy';
  images: ReviewImageGallerySelection['images'];
  onOpenImage?: (selection: ReviewImageGallerySelection) => void;
};

const ReviewImagePreviewContext = createContext<ReviewImagePreviewContextValue>({
  imageLoading: 'lazy',
  images: []
});

export const ReviewCommentBody = memo(function ReviewCommentBody({
  body,
  compact = false,
  imageUrls = EMPTY_IMAGE_URLS,
  imageLoading = 'lazy',
  onOpenImage,
  onOpenFile,
  resolveCodeReference,
  fileLinkTarget,
  aiMessageTheme
}: {
  body: string;
  aiMessageTheme?: DiffSyntaxTheme;
  onOpenFile?: (reference: CodeReference) => void;
  // Maps a written reference (e.g. a bare `machines.ts`) to a real file; undefined keeps it as code.
  resolveCodeReference?: (reference: CodeReference) => CodeReference | undefined;
  // Where a file link opens, for its tooltip and accessible name.
  fileLinkTarget?: string;
  compact?: boolean;
  imageUrls?: Record<string, string>;
  imageLoading?: 'eager' | 'lazy';
  onOpenImage?: (selection: ReviewImageGallerySelection) => void;
}): ReactElement {
  const renderedBody = useMemo(() => {
    const withoutMetadata = body
      .replace(/<!--[\s\S]*?-->/gu, '')
      .replace(/<details>[\s\S]*?<\/details>/gu, '')
      .trim();
    const visibleBody = withoutMetadata || body.trim();
    return resolveReviewImageMarkdown(visibleBody, imageUrls);
  }, [body, imageUrls]);

  const images = useMemo(() => getReviewImages(renderedBody), [renderedBody]);
  const previewContext = useMemo<ReviewImagePreviewContextValue>(
    () => ({ imageLoading, images, onOpenImage, aiMessageTheme }),
    [imageLoading, images, onOpenImage, aiMessageTheme]
  );

  const components = useMemo<Components>(() => {
    const resolveReference = (reference: CodeReference | undefined) =>
      reference && resolveCodeReference ? resolveCodeReference(reference) : reference;

    return {
      a: ({ children, href }) => {
        const reference = onOpenFile && href ? resolveReference(parseCodeReference(href)) : undefined;
        if (reference && onOpenFile) return <EvidenceFileLink reference={reference} target={fileLinkTarget} onOpen={onOpenFile} />;
        return <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
      },
      code: ({ children, className }) => {
        const reference = onOpenFile && !className && typeof children === 'string' ? resolveReference(parseCodeReference(children)) : undefined;
        if (reference && onOpenFile) return <EvidenceFileLink reference={reference} target={fileLinkTarget} onOpen={onOpenFile} />;
        return <code className={className}>{children}</code>;
      },
      pre: MarkdownPre,
      table: ({ children }) => aiMessageTheme ? <div className="ai-message-table"><table>{children}</table></div> : <table>{children}</table>,
      img: MarkdownImage
    };
  }, [aiMessageTheme, fileLinkTarget, onOpenFile, resolveCodeReference]);

  return (
    <ReviewImagePreviewContext.Provider value={previewContext}>
      <div className={`review-line-comment-body${aiMessageTheme ? ' ai-message-body' : ''}`} data-compact={compact}>
        <ReactMarkdown
          remarkPlugins={REMARK_PLUGINS}
          urlTransform={transformCommentUrl}
          skipHtml
          components={components}
        >
          {renderedBody}
        </ReactMarkdown>
      </div>
    </ReviewImagePreviewContext.Provider>
  );
});

// Stable component identity preserves wrap/copy state when findings refresh.
function MarkdownPre({ children, node }: ComponentProps<'pre'> & ExtraProps) {
  const { aiMessageTheme } = useContext(ReviewImagePreviewContext);
  const code = node?.children.find(child => child.type === 'element' && child.tagName === 'code');
  if (code?.type !== 'element') return <pre>{children}</pre>;
  const contents = code.children.map(child => child.type === 'text' ? child.value : '').join('');
  const classes = code.properties.className;
  const language = Array.isArray(classes) ? String(classes.find(value => String(value).startsWith('language-')) ?? '').replace(/^language-/, '') : '';
  if (language.toLowerCase() === 'mermaid') return <MermaidDiagram key={contents} source={contents} />;
  if (!aiMessageTheme) return <pre>{children}</pre>;
  return <AiMessageCodeBlock key={contents} code={contents} language={language} theme={aiMessageTheme} />;
}

function MarkdownImage({
  alt,
  src,
  title
}: ComponentProps<'img'>): ReactElement {
  const [failedSrc, setFailedSrc] = useState<string>();
  const { imageLoading, images, onOpenImage } = useContext(ReviewImagePreviewContext);

  if (!src || failedSrc === src) {
    return (
      <span className="review-markdown-image-fallback">
        {alt || 'Image unavailable'}
      </span>
    );
  }

  const openImage = (): void => {
    if (!onOpenImage) {
      return;
    }

    const index = images.findIndex((image) => image.src === src);
    onOpenImage({
      images: index >= 0 ? images : [{ src, alt: alt ?? '' }],
      index: Math.max(index, 0)
    });
  };

  return (
    <img
      src={src}
      alt={alt ?? ''}
      title={title}
      loading={imageLoading}
      data-expandable={Boolean(onOpenImage)}
      role={onOpenImage ? 'button' : undefined}
      tabIndex={onOpenImage ? 0 : undefined}
      aria-label={onOpenImage ? `Open ${alt || 'image'} preview` : undefined}
      onClick={openImage}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          openImage();
        }
      }}
      onError={() => setFailedSrc(src)}
    />
  );
}
