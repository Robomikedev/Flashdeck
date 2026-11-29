'use strict';

/* -------------------------------------------------------------------
   5. RESILIENT QUESTION FORMAT PARSER
   ------------------------------------------------------------------- */
function parseQuestionsText(raw) {
  const normalized = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');

  let title = 'REFRESHER PROBLEM';
  const questions = [];

  const reQuestion = /^\s*(\d+)\s*[\.\)]\s+(.+)$/;
  const reChoice = /^\s*([a-fA-F])\s*[\.\)]\s+(.+)$/;
  const reAnswer = /^\s*ANS(?:WER)?\s*[:\-]\s*([a-fA-F])\b(.*)$/i;
  const reHeaderIgnore = /^\s*MULTIPLE\s+CHOICE\s*$/i;
  const reFileBreak = /^\s*---+\s*FILE:.*?---+\s*$/i;

  // Find first question line index to extract primary Title before it
  let firstQIdx = lines.findIndex((line) => reQuestion.test(line));
  if (firstQIdx === -1) firstQIdx = lines.length;

  let foundFirstTitle = false;
  for (let i = 0; i < firstQIdx; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed || reHeaderIgnore.test(trimmed)) continue;
    if (reFileBreak.test(trimmed)) {
      foundFirstTitle = false;
      continue;
    }
    if (!foundFirstTitle) {
      title = trimmed;
      foundFirstTitle = true;
    }
  }

  let currentQ = null;
  let currentSectionTitle = title;
  let mode = 'idle'; // 'idle' | 'fileHeader' | 'question' | 'choice' | 'explanation'

  for (let i = firstQIdx; i < lines.length; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    // Reset question/header state across merged file boundaries
    if (reFileBreak.test(trimmed)) {
      if (currentQ) {
        questions.push(finalizeQuestion(currentQ));
        currentQ = null;
      }
      currentSectionTitle = '';
      mode = 'fileHeader';
      continue;
    }

    // Ignore standalone MULTIPLE CHOICE header if repeated
    if (reHeaderIgnore.test(trimmed)) continue;

    // Check for new numbered question
    const qMatch = rawLine.match(reQuestion);
    if (qMatch) {
      if (currentQ) questions.push(finalizeQuestion(currentQ));
      currentQ = {
        originalNumber: qMatch[1],
        sectionTitle: currentSectionTitle || title,
        question: qMatch[2].trim(),
        choices: [],
        answer: '',
        explanation: ''
      };
      mode = 'question';
      continue;
    }

    if (!currentQ) {
      if (mode === 'fileHeader' && trimmed && !currentSectionTitle) {
        currentSectionTitle = trimmed;
      }
      continue;
    }

    // Check for ANS: <letter>
    const ansMatch = rawLine.match(reAnswer);
    if (ansMatch) {
      currentQ.answer = ansMatch[1].toUpperCase();
      const trailing = (ansMatch[2] || '').trim();
      if (trailing) {
        currentQ.explanation = trailing;
      }
      mode = 'explanation';
      continue;
    }

    // Check for choice a.-f. (only before answer is reached)
    if (mode !== 'explanation') {
      const cMatch = rawLine.match(reChoice);
      if (cMatch) {
        currentQ.choices.push({
          letter: cMatch[1].toUpperCase(),
          text: cMatch[2].trim()
        });
        mode = 'choice';
        continue;
      }
    }

    // Blank line handling
    if (!trimmed) {
      if (mode === 'explanation' && currentQ.explanation) {
        currentQ.explanation += '\n';
      }
      continue;
    }

    // Continuation lines
    if (mode === 'question') {
      currentQ.question += '\n' + trimmed;
    } else if (mode === 'choice' && currentQ.choices.length > 0) {
      currentQ.choices[currentQ.choices.length - 1].text += '\n' + trimmed;
    } else if (mode === 'explanation') {
      currentQ.explanation = currentQ.explanation
        ? currentQ.explanation + '\n' + trimmed
        : trimmed;
    }
  }

  if (currentQ) {
    questions.push(finalizeQuestion(currentQ));
  }

  const seenIds = {};
  questions.forEach((q) => {
    const seed = `${q.originalNumber}|${q.question.slice(0, 140)}|${q.answer}`;
    let h = 2166136261;
    for (let i = 0; i < seed.length; i++) {
      h ^= seed.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const base = 'q_' + (h >>> 0).toString(36);
    const occ = (seenIds[base] || 0) + 1;
    seenIds[base] = occ;
    q.noteId = occ === 1 ? base : `${base}_${occ}`;
  });

  return { title, questions };
}
function finalizeQuestion(q) {
  return {
    ...q,
    question: q.question.trim(),
    explanation: q.explanation.trim()
  };
}
