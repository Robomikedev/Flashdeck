'use strict';

/* -------------------------------------------------------------------
   5. FLASHCARDS WORLD CSV CONVERTER & QUESTION FORMAT PARSER
   ------------------------------------------------------------------- */
function detectCsvDelimiter(raw) {
  const sample = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').filter((l) => l.trim().length > 0).slice(0, 6);
  const counts = { ',': 0, ';': 0, '\t': 0 };

  for (let s = 0; s < sample.length; s++) {
    const line = sample[s];
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (!inQuotes && (ch === ',' || ch === ';' || ch === '\t')) {
        counts[ch]++;
      }
    }
  }

  if (counts['\t'] > counts[','] && counts['\t'] >= counts[';']) return '\t';
  if (counts[';'] > counts[','] && counts[';'] > counts['\t']) return ';';
  return ',';
}

function parseCsvRows(raw) {
  const cleaned = String(raw || '').replace(/^\uFEFF/, '');
  if (!cleaned.trim()) return [];

  const delimiter = detectCsvDelimiter(cleaned);
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"' && field.length === 0) {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && cleaned[i + 1] === '\n') i++;
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) {
        rows.push(row);
      }
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((cell) => cell.length > 0)) {
      rows.push(row);
    }
  }

  return rows;
}

function isCsvHeaderRow(cells) {
  if (!cells || cells.length < 2) return false;
  const c0 = cells[0].toLowerCase().trim();
  const c1 = cells[1].toLowerCase().trim();
  const frontHeaders = new Set(['front', 'term', 'question', 'prompt', 'word', 'card front', 'q', 'front text']);
  const backHeaders = new Set(['back', 'definition', 'answer', 'correct', 'correct answer', 'meaning', 'translation', 'card back', 'a', 'back text', 'option 1', 'option a', 'choice a']);
  return frontHeaders.has(c0) && backHeaders.has(c1);
}

function formatCsvTitleFromFilename(fileName) {
  const base = String(fileName || '').replace(/\.csv$/i, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
  return base || 'FLASHCARDS WORLD DECK';
}

function cleanCsvCell(val) {
  return String(val || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .trim();
}

function convertCsvToFlashdeckText(raw, fileName) {
  const rows = parseCsvRows(raw);
  if (rows.length === 0) return '';

  const title = formatCsvTitleFromFilename(fileName);
  let startIdx = 0;
  let headerCells = null;

  if (isCsvHeaderRow(rows[0])) {
    headerCells = rows[0].map((c) => cleanCsvCell(c).toLowerCase());
    startIdx = 1;
  }

  let frontColIdx = 0;
  let backColIdx = 1;
  let expColIdx = -1;
  let correctColIdx = -1;
  const optionColIndices = [];

  const reExpHeader = /^(explanations?|hints?|notes?|rationales?|examples?|details?|comments?)$/i;
  const reMetaHeader = /^(card\s*id|id|uuid|guid|links?|urls?|images?|audio|sound|media|tags?|category|deck|folder|status|box|level|starred|favorite|created.*|updated.*|modified.*|timestamp|date)$/i;
  const reCorrectHeader = /^(correct(\s*answer)?|right\s*answer|answer\s*key|key)$/i;
  const reOptionHeader = /^(option|choice|distractor|wrong|incorrect|alt|answer\s*[a-f1-6])/i;
  const reUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const reUrl = /^https?:\/\/\S+$/i;

  if (headerCells) {
    expColIdx = headerCells.findIndex((h) => reExpHeader.test(h));
    correctColIdx = headerCells.findIndex((h) => reCorrectHeader.test(h));
    for (let c = 0; c < headerCells.length; c++) {
      if (c === frontColIdx || c === expColIdx || c === correctColIdx) continue;
      if (reMetaHeader.test(headerCells[c])) continue;
      if (reOptionHeader.test(headerCells[c])) {
        optionColIndices.push(c);
      }
    }
  }

  const letters = ['a', 'b', 'c', 'd', 'e', 'f'];
  const reEmbeddedChoice = /^\s*[a-fA-F]\s*[\.\)]\s+.+/m;
  const reLeadingNum = /^\s*\d+\s*[\.\)]\s+/;
  const blocks = [title];
  let qNum = 1;

  for (let r = startIdx; r < rows.length; r++) {
    const cells = rows[r];
    const front = cleanCsvCell(cells[frontColIdx]);
    const back = cleanCsvCell(cells[backColIdx]);
    const correctCell = correctColIdx >= 0 ? cleanCsvCell(cells[correctColIdx]) : '';
    const correctText = correctCell || back;
    if (!front && !correctText) continue;

    const cleanFront = front.replace(reLeadingNum, '').trim() || front;
    const expParts = [];
    if (expColIdx >= 0) {
      const expVal = cleanCsvCell(cells[expColIdx]);
      if (expVal) expParts.push(expVal);
    }
    if (correctColIdx >= 0 && correctCell && back && back.toLowerCase() !== correctCell.toLowerCase()) {
      expParts.push(back);
    }
    const expFromCol = expParts.join('\n\n');

    // Collect option columns (supports Answer 1..5 + Correct answer as well as headerless MCQ CSVs)
    const rawOptions = [];
    if (headerCells) {
      for (let i = 0; i < optionColIndices.length; i++) {
        const val = cleanCsvCell(cells[optionColIndices[i]]);
        if (val && !reUuid.test(val) && !reUrl.test(val)) rawOptions.push(val);
      }
    } else {
      for (let c = 2; c < cells.length; c++) {
        const val = cleanCsvCell(cells[c]);
        if (val && !reUuid.test(val) && !reUrl.test(val)) rawOptions.push(val);
      }
    }

    if (rawOptions.length > 0 && (correctText || rawOptions.length >= 2)) {
      const seen = new Set();
      const uniqueOptions = [];
      for (let i = 0; i < rawOptions.length && uniqueOptions.length < 6; i++) {
        const key = rawOptions[i].toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        uniqueOptions.push(rawOptions[i]);
      }

      // Resolve correct answer against explicit Answer 1..6 columns
      let matchedIdx = -1;
      if (correctText) {
        matchedIdx = uniqueOptions.findIndex((o) => o.toLowerCase() === correctText.toLowerCase());
        if (matchedIdx === -1 && /^[a-f]$/i.test(correctText)) {
          const letterIdx = letters.indexOf(correctText.toLowerCase());
          if (letterIdx >= 0 && letterIdx < uniqueOptions.length) matchedIdx = letterIdx;
        } else if (matchedIdx === -1 && /^[1-6]$/.test(correctText)) {
          const numIdx = Number(correctText) - 1;
          if (numIdx >= 0 && numIdx < uniqueOptions.length) matchedIdx = numIdx;
        }
      }

      let finalOptions;
      let ansLetter = '';

      if (matchedIdx >= 0) {
        // Explicit Answer 1..5 already contains the correct answer: preserve exact source order
        finalOptions = uniqueOptions;
        ansLetter = letters[matchedIdx].toUpperCase();
      } else if (correctText) {
        // Distractor-only columns (Col B = Correct, Col C+ = Distractors): merge and shuffle
        const merged = [{ text: correctText, isCorrect: true }];
        for (let i = 0; i < uniqueOptions.length && merged.length < 6; i++) {
          merged.push({ text: uniqueOptions[i], isCorrect: false });
        }
        const shuffled = shuffleArray(merged);
        const correctIdx = shuffled.findIndex((o) => o.isCorrect);
        finalOptions = shuffled.map((o) => o.text);
        ansLetter = letters[Math.max(0, correctIdx)].toUpperCase();
      } else {
        finalOptions = uniqueOptions;
      }

      const lines = [`${qNum}. ${cleanFront}`];
      finalOptions.forEach((optText, i) => {
        lines.push(`${letters[i]}. ${optText}`);
      });
      lines.push('');
      if (ansLetter) lines.push(`ANS: ${ansLetter}`);
      if (expFromCol) lines.push(expFromCol);

      blocks.push(lines.join('\n'));
      qNum++;
    } else if (reEmbeddedChoice.test(cleanFront) && correctText) {
      const lines = [`${qNum}. ${cleanFront}`, ''];
      if (/^\s*ANS(?:WER)?\s*[:\-]/i.test(correctText)) {
        lines.push(correctText);
      } else {
        lines.push(`ANS: ${correctText}`);
      }
      if (expFromCol) lines.push(expFromCol);

      blocks.push(lines.join('\n'));
      qNum++;
    } else {
      const lines = [`${qNum}. ${cleanFront}`];
      if (correctText) {
        lines.push(`ANS: ${correctText}`);
      }
      if (expFromCol) {
        lines.push(`EXP: ${expFromCol}`);
      }
      blocks.push(lines.join('\n'));
      qNum++;
    }
  }

  return blocks.join('\n\n');
}

function parseQuestionsText(raw) {
  const normalized = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');

  let title = 'REFRESHER PROBLEM';
  const questions = [];

  const reQuestion = /^\s*(\d+)\s*[\.\)]\s+(.+)$/;
  const reChoice = /^\s*(?:([a-fA-F])\s*[\.\)]\s+|([A-F])[\.\)](?=\d))(.+)$/;
  const reMcAnswer = /^\s*ANS(?:WER)?\s*[:\-]\s*\(?\s*([a-fA-F])\s*\)?(?:$|[\.\):\-]\s*(.*)$|\s+(.*)$)/i;
  const reNestedAnsLetter = /^\(?\s*ANS(?:WER)?\.?\s*[:\-]?\s*([a-fA-F])\s*\)?$/i;
  const reAnyAnswer = /^\s*ANS(?:WER)?\s*[:\-]\s*(.+)$/i;
  const reExplicitExp = /^\s*(?:EXP(?:LANATION)?)\s*[:\-]\s*(.*)$/i;
  const reHeaderIgnore = /^\s*MULTIPLE\s+CHOICE\s*$/i;
  const reFileBreak = /^\s*---+\s*FILE:.*?---+\s*$/i;

  const normCmp = (s) => String(s || '').replace(/[\.\s]+$/, '').replace(/\s+/g, ' ').trim().toLowerCase();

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
  let mode = 'idle'; // 'idle' | 'fileHeader' | 'question' | 'choice' | 'directAnswer' | 'explanation'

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
        directAnswer: '',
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

    // Check for explicit EXP: / EXPLANATION: label (useful on Q&A cards)
    if (mode === 'directAnswer') {
      const expMatch = rawLine.match(reExplicitExp);
      if (expMatch) {
        const expText = (expMatch[1] || '').trim();
        if (expText) currentQ.explanation = expText;
        mode = 'explanation';
        continue;
      }
    }

    // Check for ANS: <letter or direct answer text> (never overwrite an active directAnswer)
    const anyAnsMatch = rawLine.match(reAnyAnswer);
    if (anyAnsMatch && mode !== 'explanation' && mode !== 'directAnswer') {
      const fullAnsText = (anyAnsMatch[1] || '').trim();
      if (currentQ.choices.length > 0) {
        // Detect multi-part answers (e.g. A. 10\nB. 4\nC. 8\nD. 9.11)
        let nextNonEmpty = '';
        for (let j = i + 1; j < lines.length; j++) {
          if (lines[j].trim()) {
            nextNonEmpty = lines[j].trim();
            break;
          }
        }
        const isMultiPartAns = /^[b-fB-F]\s*[\.\)]\s*\S/.test(nextNonEmpty);

        const mcMatch = rawLine.match(reMcAnswer);
        let letterCandidate = '';
        let trailing = '';
        if (mcMatch) {
          letterCandidate = mcMatch[1].toUpperCase();
          trailing = (mcMatch[2] !== undefined ? mcMatch[2] : (mcMatch[3] || '')).trim();
        } else {
          const nestedMatch = fullAnsText.match(reNestedAnsLetter);
          if (nestedMatch) {
            letterCandidate = nestedMatch[1].toUpperCase();
          }
        }

        const matchedByLetter = letterCandidate
          ? currentQ.choices.find((c) => c.letter === letterCandidate)
          : null;

        if (matchedByLetter && !isMultiPartAns) {
          currentQ.answer = letterCandidate;
          if (trailing) {
            const nt = normCmp(trailing);
            const nc = normCmp(matchedByLetter.text);
            if (nt && nt !== nc && !nc.startsWith(nt)) {
              currentQ.explanation = trailing;
            }
          }
          mode = 'explanation';
        } else {
          const matchedChoice = currentQ.choices.find(
            (c) => normCmp(c.text) === normCmp(fullAnsText)
          );
          if (matchedChoice && !isMultiPartAns) {
            currentQ.answer = matchedChoice.letter;
            mode = 'explanation';
          } else {
            currentQ.directAnswer = fullAnsText;
            mode = 'directAnswer';
          }
        }
      } else {
        // 2-column Q&A flashcard (no multiple-choice options)
        currentQ.directAnswer = fullAnsText;
        mode = 'directAnswer';
      }
      continue;
    }

    // Check for choice a.-f. (only before answer is reached)
    if (mode !== 'explanation' && mode !== 'directAnswer') {
      const cMatch = rawLine.match(reChoice);
      if (cMatch) {
        currentQ.choices.push({
          letter: (cMatch[1] || cMatch[2]).toUpperCase(),
          text: cMatch[3].trim()
        });
        mode = 'choice';
        continue;
      }
    }

    // Blank line handling
    if (!trimmed) {
      if (mode === 'explanation' && currentQ.explanation) {
        currentQ.explanation += '\n';
      } else if (mode === 'directAnswer' && currentQ.directAnswer) {
        currentQ.directAnswer += '\n';
      }
      continue;
    }

    // Continuation lines
    if (mode === 'question') {
      currentQ.question += '\n' + trimmed;
    } else if (mode === 'choice' && currentQ.choices.length > 0) {
      currentQ.choices[currentQ.choices.length - 1].text += '\n' + trimmed;
    } else if (mode === 'directAnswer') {
      currentQ.directAnswer = currentQ.directAnswer
        ? currentQ.directAnswer + '\n' + trimmed
        : trimmed;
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
    const ansSeed = q.answer || (q.directAnswer ? q.directAnswer.slice(0, 60) : '');
    const seed = `${q.originalNumber}|${q.question.slice(0, 140)}|${ansSeed}`;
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
    directAnswer: (q.directAnswer || '').trim(),
    explanation: q.explanation.trim()
  };
}