import sys,io,json,os,base64,zipfile
from xml.sax.saxutils import escape
v=json.loads(sys.stdin.buffer.read(16*1024*1024));out=io.BytesIO()
def ensure(value,message='Invalid render input'):
 if not value:raise ValueError(message)
def font():
 from reportlab.pdfbase import pdfmetrics
 from reportlab.pdfbase.ttfonts import TTFont
 for p in [os.getenv('REPORT_FONT',''),'/usr/share/fonts/liberation-sans/LiberationSans-Regular.ttf','/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf','/usr/share/fonts/dejavu-sans-fonts/DejaVuSans.ttf','C:/Windows/Fonts/arial.ttf']:
  if p and os.path.isfile(p):pdfmetrics.registerFont(TTFont('Body',p));return 'Body'
 raise RuntimeError('REPORT_FONT missing')
if v['kind']=='qr':
 from reportlab.graphics.barcode.qrencoder import QRCode,QRErrorCorrectLevel
 from PIL import Image,ImageDraw
 q=QRCode(None,QRErrorCorrectLevel.M);q.addData(v['payload']);q.make();n=q.getModuleCount();s=12;b=4;im=Image.new('RGB',((n+8)*s,)*2,'white');draw=ImageDraw.Draw(im)
 for y in range(n):
  for x in range(n):
   if q.isDark(y,x):draw.rectangle(((x+b)*s,(y+b)*s,(x+b+1)*s-1,(y+b+1)*s-1),fill='black')
 png=io.BytesIO();im.save(png,format='PNG')
 if v['format']=='png':out.write(png.getvalue())
 else:
  from reportlab.pdfgen import canvas
  from reportlab.lib.utils import ImageReader,simpleSplit
  from reportlab.lib.pagesizes import A4
  c=canvas.Canvas(out,pagesize=A4);w,h=A4;f=font();c.setFont(f,22);c.drawCentredString(w/2,h-65,'PRAKTIKA.KG');c.setFont(f,15);y=h-105
  for line in simpleSplit(v['name'][:200],f,15,w-80):c.drawCentredString(w/2,y,line);y-=22
  c.drawImage(ImageReader(png),w/2-170,y-360,340,340);y-=395;c.setFont(f,11)
  for text in ['Посещаемость → Отметка по QR-коду','Сканируйте код и разрешите разовую геолокацию.','Код работает с бумаги и экрана на месте практики.']:
   for line in simpleSplit(text,f,11,w-80):c.drawCentredString(w/2,y,line);y-=18
  c.save()
elif v['kind']=='report':
 ensure(len(v['rows'])<=500)
 if v['format']=='xlsx':
  from openpyxl import Workbook
  from openpyxl.styles import Font,PatternFill
  from openpyxl.utils import get_column_letter
  w=Workbook();ws=w.active;ws.title='Практика';ws.append(v['headers']);ws.freeze_panes='A2'
  for c in ws[1]:c.font=Font(bold=True,color='FFFFFF');c.fill=PatternFill('solid',fgColor='003564')
  for row in v['rows']:ws.append([("'"+x if x[:1] in ['=','+','-','@','\t','\r'] else x)if isinstance(x,str)else x for x in row])
  for i in range(1,len(v['headers'])+1):ws.column_dimensions[get_column_letter(i)].width=24
  w.save(out)
 else:
  from reportlab.platypus import SimpleDocTemplate,Paragraph,Table,TableStyle
  from reportlab.lib.pagesizes import A4,landscape
  from reportlab.lib.styles import ParagraphStyle
  from reportlab.lib import colors
  f=font();st=ParagraphStyle('cell',fontName=f,fontSize=8,leading=11);rows=[[Paragraph(escape(str(x)),st)for x in row]for row in [v['headers']]+v['rows']];t=Table(rows,repeatRows=1,colWidths=[(landscape(A4)[0]-48)/len(v['headers'])]*len(v['headers']));t.setStyle(TableStyle([('GRID',(0,0),(-1,-1),.3,colors.lightgrey),('BACKGROUND',(0,0),(-1,0),colors.HexColor('#EAF3FF')),('VALIGN',(0,0),(-1,-1),'TOP')]));SimpleDocTemplate(out,pagesize=landscape(A4),rightMargin=24,leftMargin=24).build([t])
elif v['kind']=='import':
 from openpyxl import load_workbook
 data=base64.b64decode(v['bytes']);ensure(len(data)<=5*1024*1024)
 with zipfile.ZipFile(io.BytesIO(data))as z:ensure(len(z.infolist())<=100 and sum(x.file_size for x in z.infolist())<=20*1024*1024 and not any(x.flag_bits&1 for x in z.infolist()))
 w=load_workbook(io.BytesIO(data),read_only=True,data_only=False);ensure(len(w.sheetnames)==1);rows=[]
 for i,row in enumerate(w.active.iter_rows(values_only=True)):
  ensure(i<=500)
  if i==0:ensure(list(row[:3])==['email','fullName','groupId']);continue
  if not any(x is not None for x in row):continue
  ensure(len(row)==3 and not any(isinstance(x,str)and x.startswith('=')for x in row))
  rows.append(dict(zip(['email','fullName','groupId'],[str(x or '').strip()for x in row])))
 out.write(json.dumps(rows,ensure_ascii=False).encode())
else:raise RuntimeError('Unknown renderer task')
sys.stdout.buffer.write(out.getvalue())
