export async function tenderPdf(title:string,reference:string,sections:{heading:string;value:string}[]) {
  const {jsPDF}=await import('jspdf');
  const pdf=new jsPDF({unit:'mm',format:'a4'});
  let y=0;
  const line=(value:string)=>pdf.splitTextToSize(value,176) as string[];
  const page=()=>{
    pdf.setFillColor('#0F2942');
    pdf.rect(0,0,210,27,'F');
    pdf.setTextColor('#FFFFFF');
    pdf.setFont('helvetica','bold');
    pdf.setFontSize(15);
    pdf.text('AVI Healthcare Pvt. Ltd.',16,12);
    pdf.setFont('helvetica','normal');
    pdf.setFontSize(10);
    pdf.text(title,16,21);
    pdf.setTextColor('#0F2942');
    pdf.setFontSize(9);
    pdf.line(16,280,194,280);
    pdf.text(line(reference).slice(0,2),16,286);
    pdf.text(String(pdf.getNumberOfPages()),194,286,{align:'right'});
    y=39;
  };
  page();
  for(const section of sections){
    if(y>251){pdf.addPage();page();}
    pdf.setFont('helvetica','bold');
    pdf.setFontSize(11);
    for(const segment of line(section.heading)){
      if(y>268){pdf.addPage();page();pdf.setFont('helvetica','bold');pdf.setFontSize(11);}
      pdf.text(segment,16,y);y+=5;
    }
    pdf.setFont('helvetica','normal');
    pdf.setFontSize(10);
    for(const segment of line(section.value)){
      if(y>271){pdf.addPage();page();pdf.setFontSize(10);}
      pdf.text(segment,16,y);y+=5;
    }
    y+=4;
  }
  pdf.save(reference.replace(/[^a-z0-9-]/gi,'-')+'.pdf');
}

export async function prebidWord(reference:string,authority:string,items:{heading:string;value:string}[]) {
  const {Document,Footer,Header,HeadingLevel,Packer,Paragraph}=await import('docx');
  const representation=new Document({sections:[{
    headers:{default:new Header({children:[new Paragraph('AVI Healthcare Pvt. Ltd.')]})},
    footers:{default:new Footer({children:[new Paragraph(reference)]})},
    children:[new Paragraph({text:'Pre-Bid Representation',heading:HeadingLevel.TITLE}),
      new Paragraph('To: '+authority),new Paragraph('Tender: '+reference),
      new Paragraph('We request your consideration of the amendments below.'),...items.flatMap(item=>[
        new Paragraph({text:item.heading,heading:HeadingLevel.HEADING_2}),
        ...item.value.split('\n').map(text=>new Paragraph(text)),
      ]),new Paragraph('For AVI Healthcare Pvt. Ltd.')],
  }]});
  const url=URL.createObjectURL(await Packer.toBlob(representation));
  const link=document.createElement('a');
  link.href=url;
  link.download=reference.replace(/[^a-z0-9-]/gi,'-')+'-prebid.docx';
  link.click();
  window.setTimeout(()=>URL.revokeObjectURL(url),1000);
}
