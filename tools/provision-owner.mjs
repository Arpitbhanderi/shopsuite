import { provisionOwner } from '../backend/dist/security/access.js';
let password='';
for await(const chunk of process.stdin)password+=chunk;
try{await provisionOwner('owner@example.com',password.trim());console.log('Primary owner account is ready. Password stored only as a salted hash.');}catch(error){console.error(error.message);process.exitCode=1;}
