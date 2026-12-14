import { memo, useState } from 'react';
import type { Word } from '@shared/types';
import { sentenceStructure } from '@shared/structure';
import { verbLesson, type VerbLesson } from '@shared/verbLesson';
import { useDispatch } from '../state';

export function TranslationLine({ line, number }: { line: string; number: number }) {
  const [shown, setShown] = useState(true);
  return (
    <div className="translated-line">
      <button type="button" className="line-reveal" aria-expanded={shown}
        aria-label={`${shown ? '隐藏' : '显示'}第 ${number} 句译文`} onClick={() => setShown(!shown)}>
        {shown ? '译' : '显示译文'}
      </button>
      {shown && <span lang="zh-Hant">{line}</span>}
    </div>
  );
}

/** Keep the structure in reading order, not a forced SVO template. */
export const StudyGuide = memo(function StudyGuide({ words }: { words: Word[] }) {
  const dispatch = useDispatch();
  const select = (wordId: number) => dispatch({ type: 'word/select', wordId });
  const parts = sentenceStructure(words);
  const notes = [...new Set(parts.flatMap(p => p.note ? [p.note] : []))];
  // Lead with the main verb only. Embedded verbs remain reachable in the original
  // and through their phrase; the dictionary pane owns the full explanation.
  const id = parts.findLast(part => part.role === '谓语')?.wordId;
  const mainVerb = words.find(w => w.id === id && w.pos === 'verb');
  const lesson = mainVerb && verbLesson(mainVerb);
  if (!parts.length) return null;
  return (
    <div className="study-guide">
      {parts.length > 0 && (
        <div className="syntax-row" role="group" aria-label="句子结构（推测）">
          {parts.map(({ role, text, wordId }) => {
            const label = <><span className="part-role">{role}</span><span className="part-text" lang="ja">{text}</span></>;
            const key = wordId ?? `${role}:${text}`;
            return wordId == null ? <span className="part is-implicit" key={key}>{label}</span> : (
              <button className="part" key={key} type="button" onClick={() => select(wordId)}>{label}</button>
            );
          })}
        </div>
      )}
      {notes.length > 0 && <p className="part-note">{notes.join(' ')}</p>}
      {mainVerb && lesson && (
        <button type="button" className="verb-row" onClick={() => select(mainVerb.id)}
          aria-label={`查看「${mainVerb.surface}」的活用步骤：${lesson.group}，${lesson.form}`}>
          <span className="verb-example" lang="ja">{mainVerb.lemma}</span>
          <span className="verb-summary"><span>{lesson.group}</span><span>{lesson.form}</span></span>
          <span className="verb-action">看活用 <span aria-hidden="true">›</span></span>
        </button>
      )}
    </div>
  );
});

export function VerbExplanation({ lesson }: { lesson: VerbLesson }) {
  return (
    <section className="section lesson">
      <h3 className="sec-head"><span className="sec-label">动词活用</span></h3>
      <p className="lesson-form">{lesson.form}</p>
      <ol className="lesson-steps">
        {lesson.steps.map(({ text, note }, i) => (
          <li key={`${text}:${note}`}>
            <span lang="ja">{text}</span>
            {note && <p>{note}</p>}
            {i === 0 && lesson.steps.length > 1 && lesson.stem !== lesson.steps[1].note && lesson.stem && <p className="stem-rule">{lesson.stem}</p>}
          </li>
        ))}
      </ol>
    </section>
  );
}
