'use client';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
export function Markdown({children}:{children:string}){return <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml components={{img:({alt})=><span className="image-blocked">[Image omitted{alt?`: ${alt}`:''}]</span>,a:({href,children})=><a href={href} target="_blank" rel="noopener noreferrer">{children}</a>}}>{children}</ReactMarkdown>;}
