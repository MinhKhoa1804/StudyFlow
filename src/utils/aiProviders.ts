import { AiProviderId } from '../types/studyflow';

interface AiProviderInfo {
  name: string;
  /** Nhãn nhỏ dưới tên trong Cài đặt. */
  tag: string;
  keyUrl: string;
  keySite: string;
  keyPlaceholder: string;
  createKeyLabel: string;
  note: string;
}

/** Thông tin hiển thị của từng hãng AI (phần gọi máy chủ nằm ở electron/providers). */
export const AI_PROVIDER_INFO: Record<AiProviderId, AiProviderInfo> = {
  gemini: {
    name: 'Gemini',
    tag: 'Miễn phí',
    keyUrl: 'https://aistudio.google.com/app/apikey',
    keySite: 'Google AI Studio',
    keyPlaceholder: 'Dán khóa vào đây (thường bắt đầu bằng AIza...)',
    createKeyLabel: 'Create API key',
    note: 'Của Google. Có gói miễn phí, hợp nhất để bắt đầu.',
  },
  openrouter: {
    name: 'OpenRouter',
    tag: 'Có loại miễn phí',
    keyUrl: 'https://openrouter.ai/settings/keys',
    keySite: 'OpenRouter',
    keyPlaceholder: 'Dán khóa vào đây (bắt đầu bằng sk-or-...)',
    createKeyLabel: 'Create Key',
    note: 'Một khóa dùng được model của rất nhiều hãng. Model miễn phí bị giới hạn khoảng 50 câu mỗi ngày.',
  },
  claude: {
    name: 'Claude',
    tag: 'Trả phí',
    keyUrl: 'https://platform.claude.com/keys/api-keys',
    keySite: 'Claude Console',
    keyPlaceholder: 'Dán khóa vào đây (bắt đầu bằng sk-ant-...)',
    createKeyLabel: 'Create Key',
    note: 'Của Anthropic. Tính tiền theo từng câu hỏi, cần nạp tiền trước. Muốn rẻ thì chọn model Haiku. Câu nào bị bộ lọc an toàn chặn nhầm sẽ được tự chuyển sang model Claude khác.',
  },
  openai: {
    name: 'ChatGPT',
    tag: 'Trả phí',
    keyUrl: 'https://platform.openai.com/api-keys',
    keySite: 'OpenAI',
    keyPlaceholder: 'Dán khóa vào đây (bắt đầu bằng sk-...)',
    createKeyLabel: 'Create new secret key',
    note: 'Của OpenAI. Tính tiền theo từng câu hỏi, nạp tiền riêng (gói ChatGPT Plus không dùng được ở đây).',
  },
};

export const AI_PROVIDER_ORDER: AiProviderId[] = ['gemini', 'openrouter', 'claude', 'openai'];
