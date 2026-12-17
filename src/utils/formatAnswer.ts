import { ChatMessage } from '../types/studyflow';

/** Đổi một lượt hỏi đáp AI thành Markdown để chép vào ghi chú / bộ nhớ tạm. */
export function formatAnswerAsMarkdown(msg: ChatMessage): string {
  const parts = [`### Hỏi: ${msg.question}`, '', '**Theo tài liệu:**', msg.answer.fromDocuments];
  if (msg.answer.citations.length > 0) {
    parts.push(
      '',
      `*Nguồn: ${msg.answer.citations.map((c) => `${c.fileName} – trang ${c.page}`).join('; ')}*`
    );
  }
  if (msg.answer.aiExplanation) {
    parts.push('', '**AI giải thích thêm:**', msg.answer.aiExplanation);
  }
  return parts.join('\n');
}
