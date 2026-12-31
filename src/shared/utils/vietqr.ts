import { removeVietnameseTones, toIntVND } from './vietnamese';

export interface VietBankInfo {
  bin: string;
  code: string;
  name: string;
}

export const VIET_BANKS: VietBankInfo[] = [
  { bin: '970436', code: 'VCB', name: 'Vietcombank' },
  { bin: '970407', code: 'TCB', name: 'Techcombank' },
  { bin: '970422', code: 'MB', name: 'MB Bank' },
  { bin: '970418', code: 'BIDV', name: 'BIDV' },
  { bin: '970415', code: 'CTG', name: 'VietinBank' },
  { bin: '970416', code: 'ACB', name: 'ACB' },
  { bin: '970432', code: 'VPB', name: 'VPBank' },
  { bin: '970423', code: 'TPB', name: 'TPBank' },
  { bin: '970403', code: 'STB', name: 'Sacombank' },
  { bin: '970405', code: 'AGR', name: 'Agribank' },
  { bin: '970437', code: 'HDB', name: 'HDBank' },
  { bin: '970441', code: 'VIB', name: 'VIB' },
  { bin: '970443', code: 'SHB', name: 'SHB' },
  { bin: '970448', code: 'OCB', name: 'OCB' },
  { bin: '970426', code: 'MSB', name: 'MSB' },
  { bin: '970431', code: 'EIB', name: 'Eximbank' },
  { bin: '970440', code: 'SEAB', name: 'SeABank' },
  { bin: '970449', code: 'LPB', name: 'LPBank' },
];

function tlv(id: string, value: string): string {
  const len = value.length.toString().padStart(2, '0');
  return `${id}${len}${value}`;
}

function crc16CcittFalse(input: string): string {
  let crc = 0xffff;
  for (let i = 0; i < input.length; i++) {
    crc ^= input.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export interface VietQRPayloadInput {
  bankBin: string;
  accountNumber: string;
  amount?: number;
  description?: string;
}

/**
 * Generates an EMVCo-compliant VietQR (NAPAS 247) string completely offline.
 */
export function buildVietQRPayload(input: VietQRPayloadInput): string {
  const bin = input.bankBin.replace(/\D/g, '');
  const account = input.accountNumber.replace(/\s+/g, '');
  if (!bin || !account) {
    throw new Error('Thiếu mã BIN ngân hàng hoặc số tài khoản nhận tiền.');
  }

  const amount = input.amount ? toIntVND(input.amount) : 0;
  const cleanDesc = input.description
    ? removeVietnameseTones(input.description)
        .replace(/[^a-z0-9 \-_.]/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 50)
        .toUpperCase()
    : '';

  const beneficiary = tlv('00', bin) + tlv('01', account);
  const merchantAccountInfo =
    tlv('00', 'A000000727') + tlv('01', beneficiary) + tlv('02', 'QRIBFTTA');

  let payload = '';
  payload += tlv('00', '01'); // Payload Format Indicator
  payload += tlv('01', amount > 0 ? '12' : '11'); // 12 = Dynamic (with amount), 11 = Static
  payload += tlv('38', merchantAccountInfo);
  payload += tlv('53', '704'); // VND currency code (ISO 4217)
  if (amount > 0) {
    payload += tlv('54', String(amount));
  }
  payload += tlv('58', 'VN');
  if (cleanDesc) {
    payload += tlv('62', tlv('08', cleanDesc));
  }
  payload += '6304';
  payload += crc16CcittFalse(payload);
  return payload;
}
