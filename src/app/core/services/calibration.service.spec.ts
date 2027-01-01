import { CalibrationService } from './calibration.service';

describe('CalibrationService', () => {
  beforeEach(() => localStorage.removeItem('lira-calibration'));
  afterAll(() => localStorage.removeItem('lira-calibration'));

  it('guarda, recupera y borra', () => {
    expect(new CalibrationService().save({ 72: 530.5 })).toBeTrue();
    const restored = new CalibrationService();
    expect(restored.calibration()?.frequencies).toEqual({ 72: 530.5 });
    restored.clear();
    expect(new CalibrationService().calibration()).toBeNull();
  });

  it('ignora datos dañados', () => {
    for (const bad of ['{', '5', '{}', '{"date":"2027-01-01","frequencies":{}}', '{"date":"2027-01-01","frequencies":{"72":"x"}}', '{"frequencies":{"72":530}}']) {
      localStorage.setItem('lira-calibration', bad);
      expect(new CalibrationService().calibration()).withContext(bad).toBeNull();
    }
  });
});
