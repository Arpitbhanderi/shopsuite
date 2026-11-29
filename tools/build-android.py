"""Build the Android shell with the official SDK tools; no private keys in APK."""
from pathlib import Path
import argparse, os, subprocess, zipfile, secrets
from PIL import Image

root=Path(__file__).resolve().parents[1]
parser=argparse.ArgumentParser()
parser.add_argument('--jdk',required=True,type=Path)
parser.add_argument('--sdk',default=Path(os.environ['LOCALAPPDATA'])/'Android'/'Sdk',type=Path)
args=parser.parse_args()
tools=args.sdk/'build-tools'/'36.0.0'
platform=args.sdk/'platforms'/'android-37.0'/'android.jar'
java=args.jdk/'bin'/'java.exe';javac=args.jdk/'bin'/'javac.exe';jar=args.jdk/'bin'/'jar.exe';keytool=args.jdk/'bin'/'keytool.exe'
build=root/'android'/'build';build.mkdir(parents=True,exist_ok=True)
res=root/'android'/'res'/'drawable';res.mkdir(parents=True,exist_ok=True)
Image.open(root/'electron'/'assets'/'shopsuite.png').resize((192,192),Image.Resampling.LANCZOS).save(res/'launcher.png')
def run(*parts):
    subprocess.run([str(part) for part in parts],check=True,cwd=root)
run(tools/'aapt2.exe','compile','--dir',res.parent,'-o',build/'resources.zip')
generated=build/'generated';generated.mkdir(exist_ok=True)
run(tools/'aapt2.exe','link','-I',platform,'--manifest',root/'android'/'AndroidManifest.xml','--java',generated,'-o',build/'unsigned.apk',build/'resources.zip')
classes=build/'classes';classes.mkdir(exist_ok=True)
sources=list((root/'android'/'src').rglob('*.java'))+list(generated.rglob('*.java'))
argfile=build/'sources.txt';argfile.write_text('\n'.join('"'+str(p).replace('\\','/')+'"' for p in sources),encoding='utf-8')
run(javac,'-encoding','UTF-8','-source','11','-target','11','-classpath',platform,'-d',classes,'@'+str(argfile))
run(jar,'cf',build/'classes.jar','-C',classes,'.')
dex=build/'dex';dex.mkdir(exist_ok=True)
run(java,'-cp',tools/'lib'/'d8.jar','com.android.tools.r8.D8','--lib',platform,'--min-api','26','--output',dex,build/'classes.jar')
with zipfile.ZipFile(build/'unsigned.apk','a',compression=zipfile.ZIP_DEFLATED) as archive:
    for file in dex.glob('*.dex'): archive.write(file,file.name)
run(tools/'zipalign.exe','-f','-p','4',build/'unsigned.apk',build/'aligned.apk')
signing=Path(os.environ['APPDATA'])/'EMI Manager'/'android-signing';signing.mkdir(parents=True,exist_ok=True)
password=signing/'password.txt';keystore=signing/'shopsuite.p12'
if not password.exists():password.write_text(secrets.token_urlsafe(36),encoding='utf-8')
if not keystore.exists():
    run(keytool,'-genkeypair','-keystore',keystore,'-storetype','PKCS12','-alias','shopsuite','-keyalg','RSA','-keysize','3072','-validity','10000','-dname','CN=ShopSuite,O=ShopSuite,C=IN','-storepass:file',password,'-keypass:file',password)
output=root/'release'/'ShopSuite-Android.apk';output.parent.mkdir(exist_ok=True)
run(java,'-jar',tools/'lib'/'apksigner.jar','sign','--ks',keystore,'--ks-pass','file:'+str(password),'--out',output,build/'aligned.apk')
run(java,'-jar',tools/'lib'/'apksigner.jar','verify','--verbose',output)
run(tools/'aapt2.exe','dump','badging',output)
print('Signed APK:',output)
