// Writes throwaway keys for the push check into a new temporary folder.
import {generateKeyPairSync} from 'node:crypto';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';

const dir=process.argv[2];
const pem=key=>key.export({type:'pkcs8',format:'pem'});
const ec=()=>pem(generateKeyPairSync('ec',{namedCurve:'P-256'}).privateKey);
writeFileSync(join(dir,'apns.p8'),ec());
writeFileSync(join(dir,'vapid.pem'),ec());
writeFileSync(join(dir,'fcm.json'),JSON.stringify({project_id:'aegis-test',client_email:'push@example.com',
  private_key:pem(generateKeyPairSync('rsa',{modulusLength:2048}).privateKey)}));
