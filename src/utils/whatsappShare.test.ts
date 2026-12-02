import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatStudyWhatsAppMessage,
  formatWeightWhatsAppMessage,
  formatWorkoutWhatsAppMessage,
} from './whatsappShare';

describe('whatsappShare formatters', () => {
  it('formats running workout message with pace, RPE, and wa.me URL', () => {
    const res = formatWorkoutWhatsAppMessage(
      'Eduardo',
      {
        modality: 'run',
        title: 'Series 6x400 m',
        date: '2026-04-08',
        durationMin: 42,
        distanceKm: 6.2,
        avgPaceSecPerKm: 285,
        pullupsTotal: 0,
        totalSets: 6,
        effortRpe: 8,
        shoulderStatus: 'ok',
        lumbarStatus: 'ok',
        notes: 'Buenas sensaciones en el Turia',
      },
      'https://plan.example/?preparador=cnp_1234567890abcdef'
    );
    assert.match(res.message, /Series 6x400 m/);
    assert.match(res.message, /6\.20 km/);
    assert.match(res.message, /4'45"\/km/);
    assert.ok(res.whatsappUrl.startsWith('https://wa.me/?text='));
  });

  it('formats study test result with APTO status', () => {
    const res = formatStudyWhatsAppMessage(
      'Eduardo',
      {
        label: 'Simulacro Oficial 100 preg.',
        mode: 'simulacro',
        score: 7.4,
        correct: 78,
        wrong: 8,
        blank: 14,
        total: 100,
        date: '08/04/2026',
      },
      6.5
    );
    assert.match(res.message, /7\.40 \/ 10/);
    assert.match(res.message, /APTO/);
  });

  it('formats Friday weigh-in delta cleanly', () => {
    const res = formatWeightWhatsAppMessage('Eduardo', 80.2, 78.0, '2026-04-10', 'En ayunas');
    assert.match(res.message, /80\.2 kg/);
    assert.match(res.message, /\+2\.2 kg sobre objetivo/);
  });
});
