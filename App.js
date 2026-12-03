import React, {useState} from 'react';
import {StatusBar} from 'expo-status-bar';
import {SafeAreaView, ScrollView, View, Text, TextInput, Pressable, Linking, StyleSheet, Alert} from 'react-native';
const categories=['Tutti','Moda','Casa','Vintage','Collezionismo','Giocattoli','Elettronica'];
const website='https://www.eventiefiere.com';
const market='https://marketplace.eventiefiere.com';
async function open(url){try{await Linking.openURL(url)}catch{Alert.alert('Link non disponibile','Riprova più tardi.');}}
export default function App(){
 const [tab,setTab]=useState('Home'),[query,setQuery]=useState(''),[category,setCategory]=useState('Tutti');
 const action=(label,url)=> <Pressable accessibilityRole="button" style={s.button} onPress={()=>open(url)}><Text style={s.white}>{label}</Text></Pressable>;
 return <SafeAreaView style={s.root}><StatusBar style="dark"/><View style={s.header}><Text style={s.brand}>EVENTI E FIERE</Text><Text style={s.subtitle}>MARKET · Anteprima di sviluppo</Text></View>
 <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
 {tab==='Home'&&<><Text style={s.hero}>Il mercatino che non chiude mai.</Text><Text>Compra, vendi e scopri le nostre fiere.</Text><TextInput accessibilityLabel="Cerca prodotti" style={s.input} placeholder="Cosa stai cercando?" value={query} onChangeText={setQuery}/><ScrollView horizontal showsHorizontalScrollIndicator={false}>{categories.map(c=><Pressable key={c} onPress={()=>setCategory(c)} style={[s.chip,category===c&&s.active]}><Text style={category===c?s.white:s.normal}>{c}</Text></Pressable>)}</ScrollView><Text style={s.heading}>Annunci</Text><View style={s.panel}><Text>Il catalogo non è ancora collegato. Ricerca e categorie sono in anteprima.</Text>{action('Apri marketplace esistente',market)}</View>{action('Calendario e prenotazioni',website)}</>}
 {tab==='Vendi'&&<><Text style={s.hero}>Vendi gratuitamente</Text><Text>Gli annunci base saranno sempre gratuiti. Le promozioni saranno gratuite nei primi 90 giorni dal lancio.</Text><View style={s.panel}><Text>Caricamento foto e pubblicazione non ancora attivi nella nuova app.</Text>{action('Apri marketplace esistente',market)}</View></>}
 {tab==='Preferiti'&&<><Text style={s.hero}>Preferiti</Text><Text>Disponibili dopo il collegamento al catalogo e agli account.</Text></>}
 {tab==='Chat'&&<><Text style={s.hero}>Messaggi</Text><Text>La chat protetta non è ancora attiva. Non inviare dati bancari o codici di sicurezza.</Text></>}
 {tab==='Profilo'&&<><Text style={s.hero}>Il tuo profilo</Text><Text>Gli espositori verificati avranno vantaggi promozionali. La verifica è ancora da integrare.</Text>{action('Account marketplace esistente',market+'/mio-account/')}</>}
 </ScrollView><View style={s.nav}>{['Home','Preferiti','Vendi','Chat','Profilo'].map(t=><Pressable accessibilityRole="tab" accessibilityState={{selected:tab===t}} key={t} onPress={()=>setTab(t)} style={s.navItem}><Text style={[s.navText,tab===t&&s.selected]}>{t}</Text></Pressable>)}</View></SafeAreaView>;
}
const s=StyleSheet.create({root:{flex:1,backgroundColor:'#fff',paddingTop:24},header:{padding:20,borderBottomWidth:1,borderColor:'#eee'},brand:{fontSize:25,fontWeight:'900',color:'#d90429'},subtitle:{fontSize:12,color:'#555',marginTop:4},body:{padding:20,gap:16},hero:{fontSize:30,fontWeight:'800',color:'#242424'},heading:{fontSize:20,fontWeight:'700'},input:{borderWidth:1,borderColor:'#bbb',borderRadius:12,padding:14},chip:{padding:12,borderRadius:24,backgroundColor:'#eee',marginRight:8},active:{backgroundColor:'#d90429'},white:{color:'#fff',fontWeight:'700'},normal:{color:'#222'},panel:{backgroundColor:'#f5f5f5',borderRadius:16,padding:16,gap:12},button:{backgroundColor:'#d90429',borderRadius:12,padding:15,alignItems:'center'},nav:{flexDirection:'row',borderTopWidth:1,borderColor:'#ddd',paddingVertical:16},navItem:{flex:1,alignItems:'center'},navText:{fontSize:12,color:'#555'},selected:{color:'#d90429',fontWeight:'800'}});
