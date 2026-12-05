import assert from 'node:assert/strict';
import test from 'node:test';
import { readLeadPayload, readPhoneContact } from '../../apps/web/src/leadCapture.ts';

const values = fields=>Object.fromEntries(Object.entries(fields).map(([key,field])=>[key,field.value]));
test('vCard handles folding, escaped delimiters, alternate phones, and structured address', () => {
  const result=values(readLeadPayload([
    'BEGIN:VCARD','VERSION:3.0','N:Lal;Sunder;;;','ORG:Synthetic\\; Hospital;NICU','TITLE:Biomedical',
    '  Engineer','TEL;TYPE=WORK:022-2345-6789','item1.TEL;TYPE=CELL:90000 00001',
    'EMAIL:staff@example.invalid','ADR;TYPE=WORK:;;1 Synthetic Road\\, Wing A;Palwal;Haryana;121102;India',
    'END:VCARD','BEGIN:VCARD','FN:Second person','END:VCARD',
  ].join('\r\n')));
  assert.deepEqual(result,{
    contact:'Sunder Lal',customer:'Synthetic; Hospital',designation:'Biomedical Engineer',mobile:'+912223456789',
    alternate_mobile:'+919000000001',email:'staff@example.invalid',city:'Palwal',state:'Haryana',pincode:'121102',
    hospital_address:'1 Synthetic Road, Wing A, Palwal, Haryana, 121102, India',
  });
});
test('MECARD, event URL, labeled Quick Paste, and phone picker share capture fields', () => {
  const mecard=values(readLeadPayload('MECARD:N:Lal,Sunder;ORG:Synthetic Clinic;ADR:,,1 Main Rd,Palwal,Haryana,121102,India;TEL:00919000000001;;'));
  assert.equal(mecard.contact,'Sunder Lal');
  assert.equal(mecard.city,'Palwal');
  assert.equal(mecard.mobile,'+919000000001');
  const event=values(readLeadPayload('https://expo.example.invalid/badge?name=Sunder+Lal&hospital=Synthetic+Clinic&phone=%2B442079460123'));
  assert.equal(event.contact,'Sunder Lal');
  assert.equal(event.customer,'Synthetic Clinic');
  assert.equal(event.mobile,'+442079460123');
  assert.match(event.website,/^https:\/\/expo\.example\.invalid/);
  assert.equal(values(readLeadPayload('Name: Sunder Lal | Company: Synthetic Clinic | Phone: 9000000001')).customer,'Synthetic Clinic');
  assert.deepEqual(values(readPhoneContact({name:['Sunder Lal'],tel:['9000000001'],address:[{city:'Palwal',region:'Haryana'}]})),{
    contact:'Sunder Lal',mobile:'+919000000001',city:'Palwal',state:'Haryana',hospital_address:'Palwal, Haryana',
  });
});
