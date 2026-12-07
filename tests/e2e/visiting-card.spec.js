import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';

async function cardImage(page, name, lines, turns=0, exifOrientation=0) {
  const encoded = await page.evaluate(({lines,turns,exifOrientation}) => {
    const canvas = document.createElement('canvas');
    canvas.width = turns%2?600:1100;
    canvas.height = turns%2?1100:600;
    const context = canvas.getContext('2d');
    context.fillStyle = 'white';
    context.fillRect(0,0,canvas.width,canvas.height);
    context.fillStyle = '#102c47';
    context.translate(canvas.width/2,canvas.height/2);
    context.rotate(turns*Math.PI/2);
    context.translate(-550,-300);
    context.font = '44px Arial';
    lines.forEach((line,index)=>context.fillText(line,65,90+index*73));
    return canvas.toDataURL(exifOrientation?'image/jpeg':'image/png').split(',')[1];
  },{lines,turns,exifOrientation});
  const encodedImage=Buffer.from(encoded,'base64');
  if(!exifOrientation) return { name, mimeType:'image/png', buffer:encodedImage };
  // A minimal EXIF application segment with one big-endian Orientation entry.
  const exif=Buffer.from([255,225,0,34,69,120,105,102,0,0,77,77,0,42,0,0,0,8,0,1,1,18,0,3,0,0,0,1,0,exifOrientation,0,0,0,0,0,0]);
  return { name:name.replace('.png','.jpg'), mimeType:'image/jpeg',
    buffer:Buffer.concat([encodedImage.subarray(0,2),exif,encodedImage.subarray(2)]) };
}

test('scanned leads support review, duplicate linking, batch capture and manual fallback', async ({ page }, info) => {
  test.skip(process.env.TEST_LOCAL_CARD_EDGE !== 'yes', 'Enable the disposable visiting-card Edge function.');
  const account=execFileSync(process.execPath,['scripts/bootstrap-local.mjs','--disposable'],{
    encoding:'utf8',stdio:['ignore','pipe','pipe'],
  });
  await page.goto('/');
  await page.getByLabel('Email',{exact:true}).fill(/^Email: (.+)$/m.exec(account)[1]);
  await page.getByLabel('Password',{exact:true}).fill(/^Password: (.+)$/m.exec(account)[1]);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Executive Sales & Field Operations Overview'})).toBeVisible();
  async function open(name) {
    if(info.project.name==='phone'){
      const navigation=page.getByRole('navigation',{name:'Mobile navigation'});
      if(name==='Leads') await navigation.getByRole('button',{name,exact:true}).click();
      else {
        await navigation.getByRole('button',{name:'More',exact:true}).click();
        await page.getByRole('dialog',{name:'More',exact:true}).getByRole('button',{name,exact:true}).click();
      }
    } else await page.getByRole('navigation',{name:'SalesConnect'}).getByRole('button',{name,exact:true}).click();
  }
  await open('Customers');
  await page.getByRole('button',{name:'Add Customer',exact:true}).click();
  await page.getByLabel('Customer name',{exact:true}).fill('Synthetic Scan Hospital');
  await page.getByRole('button',{name:'Save customer',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Synthetic Scan Hospital',exact:true})).toBeVisible();
  await open('Leads');
  const front = await cardImage(page, 'front.png', [
    'Synthetic Scan Hospital', 'Dr. Synthetic Doctor', 'Consultant Neonatologist', '+91 90000 00001', '1 Synthetic Road', 'Mumbai, Maharashtra 400001',
  ],info.project.name==='tablet'?3:1,info.project.name==='tablet'?6:0);
  const back = await cardImage(page, 'back.png', [
    'Secondary Clinic', 'Email: clinic@example.invalid', 'Landline: 022-2345-6789', 'www.example.invalid',
  ],2);
  const blank = await cardImage(page, 'blank.png', []);
  const cardRequests = [];
  const knownOrigins = new Set([new URL(page.url()).origin, process.env.LOCAL_SUPABASE_URL]);
  const external = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname.endsWith('/functions/v1/scan-visiting-card') && request.method()==='POST') cardRequests.push(request);
    if (url.protocol.startsWith('http') && !knownOrigins.has(url.origin)) external.push(url.origin);
  });
  if(info.project.name==='phone')await page.getByRole('button',{name:'Add New Lead',exact:true}).click();
  else await page.locator('summary').filter({hasText:'Add New Lead'}).click();
  await page.getByRole('button',{name:/Scan Visiting Card/}).click();
  const scanner=page.getByRole('dialog',{name:'Scan Visiting Card'});
  await expect(scanner.getByRole('button',{name:'Extract Details',exact:true})).toBeDisabled();
  await scanner.getByLabel('Choose front side image').setInputFiles(front);
  await expect(scanner.getByRole('img',{name:'Front side preview'})).toBeVisible();
  const rotate = scanner.getByRole('button',{name:'Rotate 90°'});
  for (let turn=0;turn<4;turn++) await rotate.click();
  await scanner.getByRole('button',{name:'Crop',exact:true}).click();
  await expect(scanner.getByRole('slider',{name:'left'})).toBeVisible();
  await scanner.getByLabel('Add Back Side').check();
  await scanner.getByLabel('Choose back side image').setInputFiles(back);
  await scanner.getByRole('button',{name:'Extract Details',exact:true}).click();
  await expect(scanner.getByRole('heading',{name:/Verify details/})).toBeFocused({timeout:20000});
  await scanner.getByText('Raw OCR text',{exact:true}).click();
  await expect(scanner.locator('.lead-raw-text pre')).toContainText('Synthetic Doctor');
  await scanner.getByText('Card preview',{exact:true}).click();
  await expect(scanner.getByRole('img',{name:'Front side reference'})).toBeHidden();
  await scanner.getByText('Card preview',{exact:true}).click();
  await expect(scanner.getByLabel('Lead source')).toHaveValue('visiting_card');
  await expect(scanner.getByLabel('Contact Full Name')).toHaveValue('Dr. Synthetic Doctor');
  await expect(scanner.getByLabel('Hospital / Organization Name')).toHaveValue('Synthetic Scan Hospital');
  await expect(scanner.getByLabel('Hospital / Organization Name')).toHaveClass('avi-card-low');
  await expect(scanner.getByLabel('Email Address')).toHaveValue('clinic@example.invalid');
  await expect(scanner.getByLabel('Designation')).toHaveValue('Consultant Neonatologist');
  await expect(scanner.getByLabel('City')).toHaveValue('Mumbai');
  await expect(scanner.getByLabel('State')).toHaveValue('Maharashtra');
  await expect(scanner.getByLabel('Pincode')).toHaveValue('400001');
  await expect(scanner.getByRole('textbox',{name:'Address',exact:true})).toHaveValue(/1 Synthetic Road/);
  await expect(scanner.getByLabel('Website',{exact:true})).toHaveValue('https://www.example.invalid');
  await expect(scanner.getByLabel('Secondary / Landline Number')).toHaveValue('+912223456789');
  expect(cardRequests).toHaveLength(0);
  expect(external).toEqual([]);
  await expect(scanner.getByText('Existing hospital or contact found')).toBeVisible();
  await scanner.getByLabel('Link a visible customer').selectOption({label:'Synthetic Scan Hospital'});
  await scanner.getByRole('button',{name:'Save & Scan Another',exact:true}).click();
  await expect(scanner.getByText(/saved. Add the next card/)).toBeVisible();
  await expect(scanner.getByRole('img',{name:'Front side preview'})).toHaveCount(0);
  await expect(scanner.getByLabel('Add Back Side')).not.toBeChecked();
  await expect(scanner.getByLabel('Contact Full Name')).toHaveCount(0);
  await scanner.getByLabel('Choose front side image').setInputFiles(blank);
  await scanner.getByRole('button',{name:'Extract Details',exact:true}).click();
  await expect(scanner.getByRole('alert')).toContainText('No readable card details found');
  await scanner.getByRole('button',{name:'Enter Details Manually',exact:true}).click();
  await expect(scanner.getByRole('img',{name:'Front side reference'})).toBeVisible();
  await scanner.getByLabel('Hospital / Organization Name').fill('Synthetic Manual Card');
  await scanner.getByLabel('Email Address').fill('manual-card@example.invalid');
  await scanner.getByRole('button',{name:'Save & Create Lead',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Synthetic Manual Card',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Documents & Duplicates',exact:true}).click();
  await expect(page.getByText('Original front side', {exact:true})).toBeVisible();
  expect(cardRequests.map(request=>request.headers()['x-avi-card-action'])).toEqual(['upload','upload']);
});
